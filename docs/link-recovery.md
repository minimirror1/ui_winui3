# 링크 복구 — 결정 문서 (Stop-and-wait ARQ)

**이 문서가 결정 문서다.** 모션 파일 전송(`0x24`–`0x28`)에서 **명령/응답 한 쌍이 통째로
사라졌을 때** 무엇으로 복구하는가에 대한 선택이 여기 기록된다. 대안 알고리즘은 여기에 없다 —
선택은 끝났고, 구현은 이 계약을 따른다.

바이트 레이아웃, 오류 코드 표, 파싱 엄격성의 근거는
[`motion-file-transfer.md`](motion-file-transfer.md) 에 있다. 이 문서는 **복구 규칙만** 다룬다.

> **전사 주의.** 이 문서의 계약(§3–§9)은 구현 지시서에 적힌 그대로다. 결정 원본
> `/tmp/link-algorithm-choice.md` 는 구현 샌드박스에서 **읽을 수 없었다** — 허용된 작업
> 디렉터리가 `/workspace/ui_winui3` 와 `/workspace/vd` 뿐이다. 따라서 §2 "왜"는 계약에서
> **역추적한 근거**이며 원본 문장이 아니다. 원본을 읽을 수 있게 되면 §2 를 원문으로
> 교체할 것. §3–§9 는 지시서와 1:1 로 대응하므로 그대로 쓸 수 있다.

---

## 1. 결정

**Stop-and-wait ARQ.** 모션 명령 하나를 한 프레임으로 보고, 침묵하면 **동일한 프레임을 다시
보낸다.** 재전송하는 쪽은 **ACC 뿐이다.** 장치는 재전송 타이머도, 재전송 큐도 갖지 않고
**중복을 멱등하게 답하기만** 한다.

---

## 2. 왜 stop-and-wait 인가

> (§2 는 역추적한 근거다 — 위 전사 주의 참조.)

* **전선에 transfer id 가 없다.** 장치는 쓰기 세션을 **하나만** 기억할 수 있다
  (`MotionWrite`, `motion-file-transfer.md` §3.3). 슬라이딩 윈도우는 여러 개의 in-flight
  전송을 식별할 무언가를 요구하는데, 그 자리가 프로토콜에 없다.
* **장치를 순수 응답자로 유지한다.** in-flight 가 하나면 장치에 시퀀스 윈도우도, 재정렬
  버퍼도, 조각별 ack 장부도 필요 없다. 펌웨어가 새로 얻는 책임은 **중복을 같은 답으로
  돌려주는 것** 하나다 (§6). 아직 존재하지도 않는 STM32 구현에 얹는 부담으로서 가장 작다.
* **빠진 계층을 정확히 채운다.** fragment 계층은 이미 **메시지 내부**의 조각 손실을 NACK
  으로 복구한다. 복구되지 않던 것은 **명령 또는 응답 전체가 사라진 경우** — 단일 조각
  메시지는 NACK 할 세션 자체가 없다. stop-and-wait 는 그 한 칸 위에서 그것만 담당한다.
* **최악 지연이 유계다 — 단, 요청이 통째로 사라진 경우는 달랐다.** 응답 창만 센 "5회 ×
  2000 ms + 대기 7500 ms = 명령당 최대 17.5 초"는 **요청이 장치에 도착한** 경우의 값이다.
  단일 조각 요청(`0x24`·`0x25`·`0x26`·`0x28`)이 **공중에서 사라지면** 장치에 RX 세션이
  없으므로 NACK 도 DONE 도 오지 않고, `send_message` 가 `Ok(false)` 를 돌려줄 때까지 ACC 는
  `SESSION_TIMEOUT_MS`(30 s)를 통째로 기다렸다 — **시도 하나의 실제 비용이 2000 ms 가 아니라
  30 초**였고, stop-and-wait 는 그동안 아무것도 하지 못했다. §3.1 의 2-인터벌 DONE 기한이
  고치는 것이 바로 이 한 칸이다. 그 뒤로 시도 하나의 비용은 **1000 ms + 2000 ms**, 명령
  하나의 최악은 5 × (1000 + 2000) + 7500 = **22.5 초**로 유계가 된다.

---

## 3. 재전송 트리거

한 번의 **시도(attempt)** 는 `SerialService::send_binary_query` 호출 **한 번**이다.

| `send_binary_query` 반환 | 처리 |
|---|---|
| `Ok(None)` — 응답 창 안에 아무것도 오지 않음 | **이 경우에만 재전송** |
| `Ok(Some(frame))` — 응답 프레임 도착 (OK **또는 모든 `ERR_*`**) | 즉시 중단. 재전송 없음 |
| `Err(..)` — 서비스 자체 실패 | 즉시 중단. **재전송하지 않는다** |

* `ERR_*` 는 **답이다.** 장치가 거절했다는 사실은 링크가 살아 있다는 뜻이므로, 같은 프레임을
  다시 보내도 같은 거절만 돌아온다.
* 명령 재전송은 **기존 응답 창이 만료된 뒤에** 시작된다. 창 자체는 건드리지 않는다.
* **fragment NACK 동작은 그대로다.** 빠진 조각은 **RX 세션이 존재할 때에만** NACK 된다.
  stop-and-wait 는 그 위 계층이며 NACK 규칙을 바꾸지 않는다.

### 3.1 송신 측 DONE 기한

`Ok(None)` 을 **언제** 보게 되는가가 §2 가 틀렸던 지점이다. ACC 의 송신기는 이제 펌웨어와
같은 시계를 쓴다.

| 역할 | 침묵을 알아채는 쪽 | 트리거 | 상수 |
|---|---|---|---|
| 여러 조각 메시지의 **수신자** | 수신자 | **1 인터벌** 동안 새 조각 없음, 또는 마지막 인덱스에 구멍 | `FRAGMENT_TIMEOUT_MS` = 500 ms, 엄격한 `>`, `CLEANUP_INTERVAL_MS` = 500 ms 주기 → NACK |
| 모든 메시지의 **송신자** (VD·펌웨어, 기존) | 송신자 | 마지막 조각 이후 **2 인터벌** 동안 DONE 도 NACK 도 없음 | `DONE_TIMEOUT_MS` = `FRAG_TIMEOUT_MS * 2` = 1000 ms, 엄격한 `>` |
| 모션 명령·fire-and-forget 명령의 **송신자** (ACC, **이번 결정**) | 송신자 | **같은 2 인터벌** | `2 * FRAGMENT_TIMEOUT_MS` = 1000 ms, 엄격한 `>`, `SESSION_TIMEOUT_MS` 대신 |
| 조회·저장 명령의 **송신자** (ACC) | 송신자 | 마지막 조각 이후 **3 초** 동안 DONE 도 NACK 도 없음 | `QUERY_DONE_TIMEOUT_MS` = 3000 ms, 엄격한 `>`, `SESSION_TIMEOUT_MS` 대신 |
| 명령 전체 (ACC) | 명령 계층 | 조각 활동도 응답도 없음 | 2000 ms 슬라이딩 창(`DEFAULT_RESPONSE_TIMEOUT_MS`) → `Ok(None)` |

* **한 인터벌은 `FRAGMENT_TIMEOUT_MS`(500 ms)**, 두 인터벌은 `2 × FRAGMENT_TIMEOUT_MS`
  (1000 ms)다. **새 숫자가 아니다**: `acc-link` 는 `DONE_TIMEOUT_MS = 2 * FRAGMENT_TIMEOUT_MS`
  라는 **파생 이름**으로 선언하고, VD 의 `DONE_TIMEOUT_MS` 와 `Src/fragment_tx.c` 의
  `FRAG_TIMEOUT_MS * 2` 와 같은 값이다.
* **엄격한 `>` 다.** 기한에 **정확히** 도착한 DONE 은 아직 유효하다 —
  `now - last_send_tick > FRAG_TIMEOUT_MS * 2` 라는 펌웨어의 비교 그대로.
* 시계는 **마지막 조각이 나간 순간**(`last_send_tick`)부터 센다. **NACK 재전송마다 다시
  시작**한다 — 방금 다시 보냈으므로 침묵이 다시 0 에서 시작하는 것이고, 이는
  `VirtualRadio::route_rx_events` 가 `done_deadline_ms` 를 재설정하는 것과 같다.
* **1000 ms 가 수신자의 500 ms NACK 보다 안전한 이유**: 조각을 하나라도 받은 수신자는 한
  인터벌 안에 NACK 을 보내고, 그 NACK 이 송신자의 2 인터벌 기한 전에 도착해 기한을 되돌린다.
  2 인터벌까지 가는 것은 **아무것도 도착하지 않은** 메시지뿐이며, 그것이 바로 stop-and-wait
  가 존재하는 경우다.
* **조각 간격**(`fragment_spacing_ms` / `inter_fragment_delay_ms`, 10–30 ms)은 이 인터벌이
  **아니다.** 두 간격(≤ 60 ms)은 DigiMesh MAC 재시도와 라우팅 지연보다 짧아 상시 오작동하고,
  펌웨어도 그것을 손실 탐지기로 쓰지 않는다. 유니캐스트로 나가는 모션 파일 쓰기가 조각마다
  TX Status 를 기다리는 시간(최대 200 ms, `docs/motion-file-transfer.md` §12)도 이 인터벌이 아니다.
* **2 인터벌의 적용 범위는 `0x24`–`0x29` 과 응답을 기다리지 않는 명령 4종**(`MOTION_CTRL`,
  `POWER_CTRL`, `ERROR_CLEAR`, `MOVE`)이다. PING 은 `SHORT_SESSION_TIMEOUT_MS` 전송 예산이 먼저
  끝난다. 4종은 DONE 결과로 판단하지 않고 뒤따르는 PING·폴링이
  실제 상태를 알려 주며 **재전송하지 않는다**. 꺼진 장치에 보낸 Stop 은 약 1 초 + PING 2 초만
  쓰고, 전체 정지는 연결된 장치부터 보낸다. 분기점은 `acc-xbee/src/correlation.rs` 의
  `done_timeout_ms(cmd)` 하나이며,
  기존 `session_timeout_ms(cmd)` 옆에 나란히 있다.
* **전체 정지는 모든 장치에 Stop 을 먼저 보내고, 그다음 확인 PING 을 한다.** 순서는 둘 다 연결된
  장치부터다. 응답 없는 장치는 뒤 장치의 Stop 을 DONE 대기(약 1 초)만큼만 늦추고, 확인 PING 은
  늦추지 않는다. 장치별 성공·실패는 확인 PING 결과로 정하므로 모든 Stop 이 나간 뒤에 알 수 있다.
  Stop 을 보낸 뒤 링크가 끊기면 확인하지 못한 장치는 실패로 보고한다.
* **긴급 명령이 먼저다.** 전체 정지, 모션 명령, 전원 명령이 포트를 기다리거나 쓰는 동안에는 상태
  폴링, 모터 폴링, 날짜별 예외 작업이 포트 줄에 서지 않는다. 먼저 줄을 서 있던 것도 차례가 오면
  아무것도 보내지 않고 양보한다(`commands::device::background_service`). 이미 송신 중인 교환 한 건은
  끊지 않는다. 사용자가 직접 실행한 조회·파일·스캔 명령은 양보 대상이 아니다.
* **조회·저장 명령**(`GET_MOTORS`, `GET_MOTOR_STATE`, `GET_FILES`, `GET_FILE`, `SAVE_FILE`,
  `VERIFY_FILE`, `GET_VERSION`, `GET/SET_OPERATE_TIME`)은 **3 초**(`QUERY_DONE_TIMEOUT_MS`)다.
  요청을 들은 장치가 하나도 없으면 30 초가 아니라 약 3 초 뒤에 포트를 놓는다. 일부라도 받은
  수신자는 약 1 초 안에 NACK 을 보내고 조용하면 반복하므로, NACK 한두 개를 잃어도 기한 안에
  다음 것이 온다. NACK 재전송마다 시계가 다시 시작하므로 긴 전송의 복구는 잘리지 않는다. 명령
  재전송은 없다. **전송 예산**(`SESSION_TIMEOUT_MS`)과 응답 대기의 절대 상한은 그대로다.
* **알려진 한계**: 시계는 마지막 조각을 **OS 직렬 버퍼에 넘긴** 순간부터 센다. 9600 baud 처럼
  UART 가 조각 송신 간격을 따라가지 못하면 버퍼에 남은 분량만큼 DONE 이 늦어져, 큰 저장이
  전달되고도 실패로 보고될 수 있다. 계산상 9600 baud 에서 약 2.5 KB 이상의 메시지가 해당한다
  (실측 아님). 기본값 115200 baud 에서는 UART 가 조각 간격보다 빨라 밀리지 않는다.
* **DONE 과 NACK 은 대상 장치의 것만 센다.** 요청은 모션 파일 쓰기(`0x26`–`0x29`)를 빼면 broadcast 이고 펌웨어는 `tar_id` 를
  보기 전에 DONE 을 보내므로, 켜진 다른 장치(그리고 같은 PAN 의 다른 ACC)도 답한다. ACC 는 응답의
  `src_id` 와 그 응답을 보낸 64비트 주소를 연결마다 기억하고, 응답을 받을 때마다 갱신한다(무선
  모듈을 바꾸면 주소가 달라진다). 대상의 주소를 알면 다른 주소의 DONE 과 NACK 은 버린다. 전송을
  끝내지도, `MAX_NACK_ROUNDS` 를 쓰지도, 재전송을 가져가지도 못한다. 주소를 아직 모르거나 대상이
  프로토콜 broadcast(`0xFF`)이면 지금까지처럼 누구의 것이든 센다(`XBeeService::send_request`).
  그래서 주소를 아는 꺼진 장치는 다른 장치가 켜져 있어도 위의 DONE 기한까지 기다린 뒤 전달 안 됨이
  된다. **알려진 한계**: 무선 모듈을 바꾼 직후에는 새 모듈이 응답을 한 번 보낼 때까지 그 DONE 과
  NACK 이 버려진다. PING 응답이 오면 바로 풀린다. 모션 파일 쓰기에서는 유니캐스트와 다음 시도의
  broadcast 가 모두 답이 없고 그동안 옛 주소에서 아무것도 들리지 않았으면 주소를 잊어서도 풀린다.
* **DONE 을 잃어도 응답이 오면 전달된 것이다.** 응답을 기다리는 명령(조회·저장·PING·모션 파일)은
  DONE 대기 중에 대상 장치와 명령이 일치하는 응답(상관기의 규칙 그대로, `CMD_ERROR` 접기 포함,
  모션은 §3.2 의 수용 술어까지 통과)이 조립되면 DONE 기한을 기다리지 않고 그 응답을 쓴다. 기한이
  지난 시점에 그런 응답이 첫 조각(index 0)을 받은 채 조립 중이면 포기하지 않고 응답 대기로
  넘어간다(`XBeeService::send_request`). 첫 조각을 아직 받지 못했으면 누구의 응답인지 알 수 없어
  지금처럼 `Ok(None)` 이다.
* **멈춘 로컬 XBee 도 링크 끊김이다.** USB 어댑터는 살아 있는데 XBee 가 멈추거나 API 모드·baud 가
  맞지 않으면 포트 오류가 나지 않는다. 상태 폴링 한 바퀴의 PING 이 모두 나갔는데 아무 장치도 답하지
  않고, 그동안 로컬 모듈에서 프레임(TX Status, 수신 데이터, AT 응답 등)이 하나도 오지 않았으면
  `SH` 를 한 번 묻는다(`XBeeService::local_radio_lost`). 그 사이에 아무 프레임 없이 두 번 연속
  답이 없으면 `serial://link-lost` 를 알려 자동 재연결한다. 장치가 모두 꺼져 있을 뿐이면 로컬
  모듈이 TX Status 와 AT 응답을 보내므로 끊지 않는다. 주기 PING 이 꺼져 있거나 장치 목록이 비어
  있으면 검사하지 않는다. 연결할 때 `SH`/`SL` 이 안 읽히면 한 번 더 읽고, 그래도 안 되면
  `acc::comm` 경고만 남기고 연결은 성공으로 둔다.
* **새 요청은 앞서 온 응답을 버리고 시작한다.** 보내기 직전에 포트에 이미 도착한 바이트를 더
  기다리지 않고 읽은 뒤, 아무도 가져가지 않은 메시지를 버린다(트래픽 모니터에는 남는다).
  프로토콜에 요청 id 가 없으므로, **보낸 뒤에** 도착하는 지난 요청의 늦은 응답은 `(장치, 명령)` 이
  같으면 여전히 가려낼 수 없다.
* 이 규칙은 `send_message` **안**, `query_locked` **아래**에 산다. 2 인터벌 포기가
  `send_message` 를 `Ok(false)` 로 만들고, `query_locked` 는 그것을 지금과 **똑같이**
  `Ok(None)` 으로 바꾼다 (fire-and-forget 명령은 지금처럼 `Ok(())` 다). `motion_files.rs` 의
  판단은 **한 줄도 바뀌지 않는다** — 침묵을
  30 초가 아니라 약 1 초 만에 보게 될 뿐이다. 30 초 **전송 예산**(`send_plan` 의 조각별
  기한 검사)도 그대로다.

### 3.2 에코된 offset 으로 지난 시도의 답을 가려낸다 (`0x24` / `0x27`)

ACC 가 동일 프레임을 다시 보내므로 **답도 둘이 될 수 있다.** 상관기(correlator)의 키는
`(device, cmd)` 뿐이라, 첫 시도의 늦은 ack 이 **다음 청크**의 질의에 매칭되어 offset 불일치로
푸시를 실패시킬 수 있다. 포기가 빨라지면 이 경로에 더 자주 닿으므로 규칙을 함께 넣는다.
`0x24` 와 `0x27` 의 응답은 자기 offset 을 **에코**하므로 그것으로 가른다.

| 에코된 offset | 처리 |
|---|---|
| 요청한 값보다 **작다** | 이미 받아들인 답의 **중복** — 버리고 **같은 응답 창 안에서 계속 기다린다.** 응답으로 세지 않고, 실패로도 만들지 않는다 |
| 요청한 값과 **같다** | 이 시도의 답 |
| 요청한 값보다 **크다** | 중복이 아니라 **장치 결함** — 지금처럼 `fold_read_chunk` / `check_chunk_ack` 가 실패시킨다 |

offset 이 없는 답(나머지 세 opcode, `ERR_*` 프레임, 파싱 불가 payload)은 **전부 그대로
받아들인다** — §3 의 "어떤 응답 프레임이든 재시도를 멈춘다"가 유지된다. 구현은
`await_response` 와 DONE 대기(§3.1)에 거는 수용 술어(`send_binary_query_accepting`)이며, 보내기
전에 이미 도착한 것을 버리는 것(§3.1)만으로는 **부족하다**: 늦은 답은 보낸 뒤에도 도착한다. 이것은
VD 의 `0x27` 중복 재-ack(§6)의 **호스트 쪽 거울**이다.

---

## 4. 경계값

| 항목 | 값 |
|---|---|
| 명령당 시도 횟수 | **5** (최초 1 + 재시도 4). push 는 신뢰도 단계에 따라 5–12 (`docs/motion-file-transfer.md` §10) |
| 재시도 1·2·3·4 직전 대기 | **500 / 1000 / 2000 / 4000 ms** |
| 시도별 타이머 | **기존 값 그대로** |
| DONE 기한 (`0x24`–`0x29`, `MOTION_CTRL`·`POWER_CTRL`·`ERROR_CLEAR`·`MOVE`) | **`DONE_TIMEOUT_MS = 2 * FRAGMENT_TIMEOUT_MS` = 1000 ms**, 마지막 조각부터, 엄격한 `>`, NACK 재전송마다 재시작 (§3.1) |
| 조회·저장 명령의 DONE 기한 | **`QUERY_DONE_TIMEOUT_MS` = 3000 ms**, 마지막 조각부터, 엄격한 `>`, NACK 재전송마다 재시작 (§3.1) |
| PING 의 DONE 기한 | **`SESSION_TIMEOUT_MS` 그대로** (2000 ms 전송 예산이 먼저 건다) |
| 명령당 최악 지연 | 5 × (1000 + 2000) + 7500 = **22.5 초**. push 2–5단계는 DONE·응답 대기와 시도 횟수가 늘어 더 길다 |

다음 상수는 **하나도 바뀌지 않는다**: `SESSION_TIMEOUT_MS`(값도, 전송 예산과 응답 상한에서의 용도도),
2000 ms 응답 창, `FRAGMENT_TIMEOUT_MS`, `MAX_NACK_ROUNDS`, `NACK_INTERVAL_MS`,
`MAX_PAYLOAD_SIZE = 30`. `DONE_TIMEOUT_MS` 는 새 숫자가 아니라
`FRAGMENT_TIMEOUT_MS` 에서 **파생된 이름**이다.

재전송은 이 파일이 소유한 모션 opcode — `0x24`, `0x25`, `0x26`, `0x27`, `0x28`, `0x29` — 에만 걸린다.
`MOTION_CTRL` 과 `SAVE_FILE` 은 재전송되지 않는다: 그래서 재시도 루프가 범용
`SerialService` 안이 아니라 `motion_files.rs` 안에 있다. `device_list_motion_files` 가 쓰는
`GET_FILES (0x20)` 도 재전송 대상이 아니다.

---

## 5. 포기(give-up) 처리

> **`0x29` 를 지원하지 않는 장치에만 적용한다.** 지원하는 장치에는 abort COMMIT 을 보내지 않고 받은 부분을
> 남겨 두며, 180초 뒤에도 세션만 닫힌다. `motion-file-transfer.md` §11.4·§11.5.

| 포기 시점 | 보고 | 추가 전송 |
|---|---|---|
| `0x26` BEGIN / `0x27` CHUNK | 푸시 실패 (저장 여부 문구는 `motion-file-transfer.md` §8.5) | 같은 경로로 abort `CMD_WRITE_FILE_COMMIT` **1건**, 최대 2회 시도 |
| `0x28` COMMIT | 실패, 상세에 **"장치가 커밋을 확인하지 않았다"** | **없음** |
| `0x24` / `0x25` | 풀 실패 | 없음 |
| **사용자 취소 (push, BEGIN 재시도·청크 루프)** | 취소, **저장되지 않음** | BEGIN/CHUNK 포기와 **같은** abort COMMIT, **1번만** |
| **사용자 취소 (push, BEGIN 전)** | 취소, 저장되지 않음 | 없음 — 전선에 나간 것이 없다 |
| **사용자 취소 (pull)** | 취소, 받은 것 없음 | 없음 (§5.1) |

* BEGIN/CHUNK 포기 시 장치는 세션을 열어 둔 채일 수 있다. abort COMMIT 은 **정상 COMMIT
  경로로 들어가** CRC 불일치 분기를 타고 부분 파일을 지우고 세션을 해제한다 — 장치에 별도
  abort 처리는 필요 없다.
* COMMIT 포기 시에는 **아무것도 더 보내지 않는다.** 장치가 이미 파일을 저장했을 수 있고,
  그 상태는 ACC 가 알 수 없다. 그래서 결과 문구는 "저장됨"도 "저장되지 않음"도 주장하지
  않고 **확인되지 않았다**고만 말한다.
* 어떤 경로에서도 결과 문구가 **저장되었다고 주장하지 않는다.**
* 무응답이 아니라 **포트 I/O 오류**(USB 분리 등)면 링크 끊김이다. 세션을 닫고
  `serial://link-lost` 를 알리며, 그 뒤로는 재전송도 abort COMMIT 도 내보내지 않는다.

### 5.1 사용자 취소도 같은 길로 나간다

취소는 **새 프로토콜이 아니다.** push 취소는 포기와 **똑같은 abort COMMIT** 을 쓰므로 장치에
추가 처리가 필요 없고(§6), pull 취소는 호스트가 조립 중이던 바이트를 버리는 것으로 끝난다 —
`0x24`/`0x25` 뒤에는 되돌릴 세션이 없으므로 **장치 쪽 읽기 abort 를 새로 만들지 않는다.**

다만 **취소를 받아들이는 지점**은 포기와 다르게 못 박혀 있다. abort COMMIT 은 평범한 COMMIT
이라서, 장치 버퍼가 `total_size` 에 못 미칠 때만 CRC 가 어긋나 부분 파일이 지워진다. 모든
바이트가 이미 들어간 뒤라면 **같은 abort COMMIT 이 파일을 저장한다.** 그래서 ACC 는 취소를
**버퍼가 확실히 모자란 곳에서만** 본다: 청크를 내보내기 직전, 그리고 BEGIN 과 마지막이 아닌
청크의 재시도 사이. **마지막 청크의 재시도, COMMIT 의 재시도, 그 사이에는 취소 검사가 없다.**
자세한 표는 `motion-file-transfer.md` §9.5.

재시도 사이의 검사는 전송 잠금을 시도 사이에 놓지 않는다. 취소된 전송이 끝나면서 놓을 뿐이다.
이미 나간 시도는 끝까지 기다린다. 아무도 DONE 을 보내지 않으면 시도 하나는 약 1초(DONE 기한)라서
정지는 최대 약 1초, push 는 abort COMMIT 까지 약 2초 뒤에 포트를 얻는다. 대상의 주소를 알면
다른 장치의 DONE 은 세지 않으므로(§3.1) 이 값이다. 주소를 모르는데 다른 장치가 DONE 을 보내면
시도 하나가 응답 대기(기본 2초)를 다 쓰므로 각각 약 2초, 4초다 (계산값).

취소된 전송은 **언제나** `success: false` + `cancelled: true` 로 끝난다. 취소 명령 자체는
진행 중인 전송이 없으면 `cancelled: false` 로 답하고, 그것은 오류가 아니라 정상이다 —
`Result` 가 아니라 DTO 를 직접 돌려주므로 오류가 될 수 없다.

---

## 6. 장치 측 중복 규칙

ACC 가 동일 프레임을 다시 보내므로, 장치는 중복을 **멱등하게** 답해야 한다.

| Opcode | 규칙 |
|---|---|
| `0x26` BEGIN | **기존 그대로** — 같은 경로면 전송을 0 에서 재시작, 다른 경로면 `ERR_TX_BUSY` |
| `0x27` CHUNK | 세션이 그 경로로 열려 있고 `offset + data_len == received` **이며** `offset < received` 이면 → **OK + 에코된 offset, 아무것도 덧붙이지 않음**. 그 밖의 모든 비연속 offset 은 **`ERR_INVALID_PARAM` 유지** |
| `0x28` COMMIT | 마지막 커밋 결과(경로, match, 장치 CRC32)를 **기억**한다. 열린 세션이 없고 경로가 기억된 경로와 같은 COMMIT → **기억된 결과로 답**. 그 밖의 세션 없는 COMMIT 은 **`ERR_INVALID_PARAM` 유지** |
| `0x24` / `0x25` | **순수 읽기 유지** — 다시 보내도 무해하므로 중복 처리가 필요 없다 |

`offset < received` 가 중복과 **정당한 길이 0 연속 청크**(`offset == received`)를 가른다.

### 6.1 세션 비활성 폐기

쓰기 세션에 **180 초** 동안 `CMD_WRITE_FILE_CHUNK` 도 `CMD_WRITE_FILE_COMMIT` 도 오지 않으면
장치는 **목적지 파일을 삭제하고 세션을 해제한다.** ACC 가 포기하고 abort COMMIT 마저 잃은
경우에도 장치가 세션을 영원히 붙들고 있지 않게 하는 마지막 그물이다.

이것이 장치가 받는 중이던 임시 버퍼를 버리는 **두 가지 길 중 하나**다. 다른 하나가 abort
패킷(§5·§5.1)이고, 둘 다 목적지 파일 삭제 + 세션 해제로 끝난다. **180 초는 이미 여기 적혀 있던
허용치 그대로이며, 두 번째 타임아웃을 만들지 않는다.**

---

## 7. 바뀌지 않는 것

opcode `0x24`–`0x28` 번호와 payload 레이아웃, 30바이트 fragment payload, CRC32 ISO-HDLC,
**match 일 때만 커밋**, 불일치 시 부분 파일 삭제, `MAX_MOTION_FILE_BYTES = 2 * 1024 * 1024`,
`Motion/` 직하 경로만 쓰기 허용, 그리고 `0x20`–`0x23` 전부 — **그대로다.**

---

## 8. 구현 파일

| 저장소 | 파일 | 내용 |
|---|---|---|
| ACC | `app/src-tauri/src/commands/motion_files.rs` | 재시도 루프, 대기 시간, abort COMMIT, 저장을 주장하지 않는 결과 문구, 순수 헬퍼의 단위 테스트, 취소 플래그와 취소 지점, 진행 이벤트, 에코된 offset 수용 규칙(§3.2) |
| ACC | `app/src-tauri/crates/acc-link/src/fragment.rs` | `DONE_TIMEOUT_MS = 2 * FRAGMENT_TIMEOUT_MS` — 파생 이름 하나 (§3.1) |
| ACC | `app/src-tauri/crates/acc-xbee/src/correlation.rs` | `done_timeout_ms(cmd)` — `0x24`–`0x29` 과 fire-and-forget 4종은 2 인터벌, PING 은 `SESSION_TIMEOUT_MS`, 나머지는 `QUERY_DONE_TIMEOUT_MS` |
| ACC | `app/src-tauri/crates/acc-xbee/src/service.rs` | `send_message` 의 DONE 기한 인자, 마지막 조각 시각, NACK 재전송 시 재시작, 엄격한 `>` |
| ACC | `app/src-tauri/crates/acc-xbee/src/serial.rs` | `send_binary_query_accepting` 수용 술어, `query_locked` 가 `done_timeout_ms(cmd)` 를 넘김 |
| ACC | `app/src-tauri/src/state.rs` | `AppState::motion_transfer` — 취소 플래그. `live_serial` 과 **별도**여야 취소가 전송 중에 도달한다 |
| ACC | `app/src/routes/device-detail/MotionTab/` | 전송 패널과 비율·속도·ETA 순수 계산 |
| ACC | `docs/motion-file-transfer.md` | 미래 STM32 계약 절, 진행·취소 계약(§9) |
| ACC | `docs/link-recovery.md` | 이 문서 |
| VD | `crates/vd-core/src/device.rs` | 중복 CHUNK 재-ack, COMMIT 마지막 결과 기억, `last_activity_ms`, `DeviceSim::advance` 의 180 s 폐기 |
| VD | `crates/vd-core/tests/motion_file_transfer.rs` | 장치 규칙 테스트, abort·180 s 가 임시 버퍼를 비우는지 |
| VD | `crates/vd-link/tests/fault_injection.rs` | `drop_outbound` 를 건 end-to-end 테스트 |
| VD | `crates/vd-ui/tests/json_contract.rs` | VD 명령 목록 고정 — 전송 개시 컨트롤이 생기지 못하게 |
| VD | `docs/motion-file-transfer.md` | 짧은 형태의 계약 + 이 문서로의 포인터 |

재시도 루프는 여전히 **범용 `SerialService` 안이 아니라** 모션 명령 경로에 있다 —
`MOTION_CTRL` 과 `SAVE_FILE` 이 재전송되지 않아야 하기 때문이다. §3.1 의 DONE 기한은 그 아래
계층의 **시계 하나**뿐이라 `acc-link` / `acc-xbee` 에 들어간다.

---

## 9. 테스트

| 테스트 | 위치 |
|---|---|
| 시도 1–4 의 `Ok(None)` 이 500/1000/2000/4000 을 예약하고, 5번째 시도에서 포기 | ACC `motion_files.rs` |
| `Err` 과 **모든** 응답 프레임은 즉시 중단 | ACC `motion_files.rs` |
| CHUNK 단계 포기는 abort COMMIT 을 **정확히 1건** 내보내고, COMMIT 포기는 **0건** | ACC `motion_files.rs` |
| 중복 CHUNK 가 덧붙이지 않고 재-ack 되며, 잘못된 offset 은 여전히 실패 | VD `vd-core` |
| 중복 COMMIT 이 저장된 결과를 다시 답한다 | VD `vd-core` |
| 기존 CRC 불일치 삭제 테스트가 그대로 성립 | VD `vd-core` (기존) |
| 180 s 폐기가 목적지를 삭제하고 세션을 해제 | VD `vd-core` |
| `acc-link` 의 빠진 조각 NACK 테스트는 **손대지 않고** 그대로 통과 | ACC `acc-link` (기존) |
| `DONE_TIMEOUT_MS == 2 * FRAGMENT_TIMEOUT_MS == 1000` | ACC `acc-link/tests/fragment_frames.rs` |
| DONE 없는 모션 전송이 30 초 예산이 아니라 2 인터벌 직후에 `Ok(false)` 를 돌려주고, 기한에 **정확히** 도착한 DONE 은 받아들인다 | ACC `acc-xbee/tests/service.rs` |
| NACK 재전송이 DONE 시계를 되돌린다 (되돌리지 않으면 같은 DONE 이 늦는다) | ACC `acc-xbee/tests/service.rs` |
| 조회·저장 명령은 3 초, PING 은 기존 DONE 기한 그대로, fire-and-forget 4종은 2 인터벌 | ACC `acc-xbee/tests/correlation.rs` |
| 유니캐스트가 전달되지 않거나 답이 없으면 broadcast 로 다시 보내고 주소를 고친다 | ACC `acc-xbee/tests/unicast.rs` |
| 주소를 아는 대상에게는 다른 무선기의 DONE·NACK 이 무효이고, 주소를 모르거나 broadcast 면 유효하다 | ACC `acc-xbee/tests/serial_service.rs` |
| 응답 없는 장치에 보낸 조회·저장은 마지막 조각 뒤 약 3 초에 포기하고, NACK 재전송이 있으면 그 시계가 다시 시작한다 | ACC `acc-xbee/tests/serial_service.rs` |
| 응답 없는 장치에 보낸 Stop 은 약 1 초 만에 포기하고 재전송하지 않는다 | ACC `acc-xbee/tests/serial_service.rs` |
| 전체 정지는 연결된 장치부터 보낸다 | ACC `lan_web.rs` |
| 전체 정지는 모든 Stop 을 보낸 뒤 확인 PING 을 하고, 긴급 명령 중에는 폴링과 날짜별 예외 작업이 포트를 잡지 않는다 | ACC `commands/urgent_tests.rs` |
| 낮은 offset 의 묵은 `0x27` ack 은 버려지고 새 ack 이 받아들여진다 (술어 없이는 묵은 쪽이 돌아온다). 버린 뒤에도 실패가 아니라 침묵으로 끝난다 | ACC `acc-xbee/tests/serial_service.rs` |
| 에코된 offset 이 낮으면 버리고, 같으면 받고, 높으면 **여전히 실패** | ACC `motion_files.rs` |
| 64 KB 를 `one_in(10)` `drop_outbound` / `drop_inbound` 양쪽에서 push·pull — 카드 바이트 동일, CRC 일치, 중복 append 없음 | VD `vd-link/tests/fault_injection.rs` |
| 진행 이벤트가 전송 바이트와 전체 크기를 실어, UI 가 비율·속도·ETA 를 계산할 수 있다 | ACC `motion_files.rs`, `transferProgress.test.ts`, `MotionTab.test.tsx` |
| 재시도 카운터가 재전송 1건당 1 을 세고 (시도 수가 아니다), 전송마다 0 에서 다시 시작 | ACC `motion_files.rs`, `MotionTab.test.tsx` |
| 바가 바이트로만 움직인다 — 이벤트 없이 시간만 흘러도 전진하지 않는다 | ACC `MotionTab.test.tsx` |
| 유휴 상태의 취소는 멱등하고 오류가 아니다 | ACC `motion_files.rs`, `MotionTab.test.tsx` |
| 전송 중 취소가 성공을 보고하지 않는다 (pull·push 양쪽) | ACC `motion_files.rs`, `MotionTab.test.tsx` |
| 취소는 abort COMMIT 이 부분 파일을 **지우는** 지점에서만 받아들여진다 | ACC `motion_files.rs` |
| 취소가 다음 전송으로 새지 않는다 | ACC `motion_files.rs` |
| abort 패킷이 임시 버퍼를 버리고 **파일을 남기지 않는다** (짧은 전송, BEGIN 직후 둘 다) | VD `vd-core` |
| 180 s 폐기가 목적지뿐 아니라 **버퍼**를 비운다 — 다음 전송에 섞이지 않는다 | VD `vd-core` |
| VD 명령 목록에 전송을 개시하는 명령이 없다 | VD `vd-ui` `json_contract.rs` |

VD 에는 ACC 의 재시도 루프가 없다. 따라서 `vd-link` 의 end-to-end 테스트는 재전송을
**테스트 본문에서 직접** 일으켜 **장치 규칙**이 실제 `VdEndpoint` 와 실제 드롭을 통과해
성립하는지를 보고, **호스트 측 재시도 스케줄 테스트는 ACC 에 둔다.**
