# Motion File Transfer — chunked binary path (`0x24`–`0x29`)

§1–§8 은 stage 1(protocol)이다. 끊긴 push 를 이어받는 `0x29` 는 **§11** 에 있고, **`0x29` 를 지원하는
장치에는 §11 이 §8.5·§8.9·§9.5·§9.7 보다 우선한다.** push 의 주소 지정과 송신 속도는 **§12** 에 있다.

Stage 1 of 3: **protocol only**. 이 문서는 ACC `acc-protocol` 과 VD(`../vd`) 가 함께 구현하는
청크 전송 계약이다. UI(Motion 탭, 파일 피커, i18n)는 stage 2 의 몫이며 여기에는 없다.

> **이 여섯 opcode 는 현재 `stm32_xbee_com` 에 없다.** `.ref/stm32_xbee_com` 의 `Inc/binary_com.h`
> 는 `0x24`–`0x2F` 를 비워 두고 있고, 이 문서는 **STM32 가 나중에 구현해야 할 계약**이다. 지금
> 이 계약을 실제로 말하는 것은 VD(가상 장치)뿐이다. 실제 보드는 SD 카드에 쓰게 되며, VD 의
> 인메모리 `SdCard` 가 그 대역이다.

---

## 1. 왜 새 opcode 인가

기존 `CMD_GET_FILE 0x21` / `CMD_SAVE_FILE 0x22` / `CMD_VERIFY_FILE 0x23` 은 ~10MB 바이너리를
실을 수 없다. 네 가지가 동시에 막는다.

| 한계 | 값 | 출처 |
|------|-----|------|
| `APP_CONTENT_MAX_LEN` | 2048 (NUL 포함) | `Inc/device_hal.h` |
| `content_len` 필드 폭 | `u16` | §4.8 SAVE_FILE 요청 |
| `BIN_TX_BUFFER_SIZE` / `FRAG_MAX_MESSAGE_SIZE` | 4096 | `Inc/binary_com.h` |
| VERIFY 비교 방식 | LF 정규화된 **텍스트** 비교 | `handle_verify_file` |

그래서 `0x21`–`0x23` 은 **작은 텍스트 파일 전용으로 그대로 남는다.** 바뀌는 것 없음. 새
opcode 는 그 옆에 추가되는 별도 경로다. `0x20`–`0x23` 의 대체물은 만들지 않는다.

---

## 2. 공통 규칙

* 모든 다중 바이트 정수는 **little-endian**. 헤더는 기존 §2.1 / §2.2 그대로
  (요청 5바이트, 응답 6바이트).
* `path_len` 은 **u16 LE**, `path` 는 **raw 바이트**다. NUL 종단을 가정하지 않는다.
* 청크 `data` 는 **raw 바이트**이고 **내부에 `0x00` 이 들어올 수 있다.** 그래서 이 payload 들은
  C 문자열 파서(`BoundedCStrLen`, `parse_path` 의 content 절반)를 **절대 통과시키지 않는다.**
* 경로 길이는 기존 경로 규칙을 따른다: `path_len >= APP_PATH_MAX_LEN(128)` → `ERR_INVALID_PARAM`.
* 파일 크기 상한은 `MAX_MOTION_FILE_BYTES = 2 * 1024 * 1024 = 2_097_152` 바이트다. 이를 넘는
  요청은 오류이고, **부분 파일을 남기지 않는다.**
* `0x24` / `0x25` 는 `APP_CONTENT_MAX_LEN` 을 **참조하지 않는다.** 2048 바이트 상한을 피하는 것이
  이 경로의 존재 이유다. 반대로 프레임 상한 4096 은 그대로 지킨다 — 한 청크가 그 안에 들어간다.
* 폴더 제한은 **쓰기에만** 걸린다. `0x26` 은 `Motion/` 직하 파일만 받는다. `0x24` / `0x25` 는
  카드의 어떤 경로든 읽을 수 있고, 목록을 `Motion/` 으로 좁히는 일은 ACC 가 한다.

### 2.1 CRC32 (ISO-HDLC)

| 항목 | 값 |
|------|-----|
| reflected polynomial | `0xEDB88320` |
| init | `0xFFFFFFFF` |
| xorout | `0xFFFFFFFF` |
| 입력 | **raw 바이트** (줄바꿈 정규화 없음, 인코딩 변환 없음) |
| 검증 벡터 | `crc32("123456789") == 0xCBF43926` |

이것은 fragment 계층의 **CRC-16 과 완전히 별개**다. CRC-16 은 한 프레임의 전송 무결성을 보고,
이 CRC32 는 파일 전체의 내용 동일성을 본다. 두 계층 모두 유지된다.

구현은 `acc-protocol::crc32` 한 곳에 있고 VD 는 같은 함수를 쓴다 — 양쪽이 각자 구현하면
"불일치" 가 어느 쪽 버그인지 알 수 없게 된다.

### 2.2 청크 크기 상한

프레임 4096 바이트 안에 응답/요청이 들어가도록 계산한 값이다. 호출자가 더 큰 값을 요구하면
**clamp 한다** (오류가 아니다). 참조 펌웨어 `Inc/binary_com.h` 가 직접 적어 둔 규칙이기도 하다 —
*"Responses above 4096 B must be rejected with CMD_ERROR."*

```
읽기: 4096 − 6(응답 헤더) − 4(offset) − 2(data_len) − 1(flags)        = 4083
쓰기: 4096 − 5(요청 헤더) − 2(path_len) − path − 4(offset) − 2(data_len) = 4083 − path.len()
```

`acc-protocol::motion::{MAX_READ_CHUNK_BYTES, max_write_chunk_len}` 가 이 두 값이다.

이것은 **상한**이다. 쓰기 청크의 실제 크기는 전송 신뢰도 단계가 정하고, 기본 단계는 2048 바이트다
(§10). 장치는 상한 안의 어떤 크기든 받아야 한다.

---

## 3. Opcode

### 3.1 `CMD_READ_FILE_CHUNK = 0x24`

**요청**

```
Offset  Size      Field      Type    Description
──────  ────────  ─────────  ──────  ───────────────────────────────────
0       2         path_len   u16     path 바이트 수 (LE)
2       path_len  path       bytes   raw, NUL 종단 아님
2+N     4         offset     u32     파일 선두로부터의 바이트 오프셋 (LE)
6+N     2         max_len    u16     원하는 최대 바이트 수 (LE)
```

**응답** (`status = OK`, `cmd = 0x24`)

```
Offset  Size      Field      Type    Description
──────  ────────  ─────────  ──────  ───────────────────────────────────
0       4         offset     u32     이 청크가 시작한 오프셋 (요청값 그대로)
4       2         data_len   u16     data 바이트 수 (LE)
6       data_len  data       bytes   raw, 내부 NUL 허용
6+L     1         flags      u8      bit0 = 1 이면 이 청크로 파일이 끝남
```

* `max_len` 이 `MAX_READ_CHUNK_BYTES(4083)` 보다 크면 그 값으로 **clamp** 한다.
* `offset + data_len == file_size` 인 청크에 `flags` bit0 이 선다. 파일 길이가 청크 크기의 정확한
  배수여도 마지막 청크에 플래그가 서므로, 호스트는 빈 청크를 한 번 더 받지 않는다.
* `offset == file_size` 는 오류가 **아니다** — 0바이트 파일이 `data_len = 0`, `flags` bit0 = 1 로
  읽히게 하려는 것이다.
* `offset > file_size` 는 **`ERR_INVALID_PARAM (0x03)`** 이다. 파일은 찾았고 범위가 틀렸으므로,
  "그런 파일 없음" 보다 "파라미터가 틀렸음" 이 맞다. 호스트가 두 상황을 구별할 수 있어야
  재시도 로직을 쓸 수 있다.
* 파일이 없으면 **`ERR_FILE_NOT_FOUND (0x04)`**.

### 3.2 `CMD_FILE_CRC32 = 0x25`

**요청**

```
0       2         path_len   u16
2       path_len  path       bytes
```

**응답**

```
0       2         path_len   u16     장치가 되돌려주는 경로
2       path_len  path       bytes
2+N     4         crc32      u32     저장된 raw 바이트의 ISO-HDLC CRC32 (LE)
```

거절 사유와 코드:

| 조건 | 코드 |
|------|------|
| payload 길이 불일치 | `ERR_INVALID_INPUT (0x01)` |
| `path_len >= 128` | `ERR_INVALID_PARAM (0x03)` |
| 파일 없음 | `ERR_FILE_NOT_FOUND (0x04)` |

`path_len` 규칙은 §2 의 공통 규칙이며 읽기 opcode 에도 걸린다 — 128바이트 버퍼에 담기지 않는
경로는 그 이름으로 파일을 찾아보기 **전에** 길이로 거절된다.

### 3.3 `CMD_WRITE_FILE_BEGIN = 0x26`

**요청**

```
0       2         path_len       u16
2       path_len  path           bytes
2+N     4         total_size     u32    보낼 전체 바이트 수 (LE)
6+N     4         expected_crc32 u32    그 전체 바이트의 CRC32 (LE)
```

**응답**

```
0       2         path_len   u16
2       path_len  path       bytes
```

거절 사유와 코드:

| 조건 | 코드 |
|------|------|
| payload 길이 불일치 | `ERR_INVALID_INPUT (0x01)` |
| `path_len >= 128` | `ERR_INVALID_PARAM (0x03)` |
| `total_size > 2_097_152` | `ERR_INVALID_PARAM (0x03)` |
| 경로가 `Motion/` 직하의 단일 파일이 아님 | `ERR_INVALID_PARAM (0x03)` |
| **다른 경로로** 세션이 이미 열려 있음 | `ERR_TX_BUSY (0x07)` |

경로 규칙 — `Motion/<name>` 이고 `<name>` 은:

* 비어 있지 않다
* `/` 또는 `\` 를 포함하지 않는다 (하위 디렉터리 금지)
* `.` 도 `..` 도 아니다
* NUL 바이트를 포함하지 않는다

`Motion` 접두사는 **대소문자를 구분한다.** 기존 `Media/` 와 같은 표기 방식이다.

BEGIN 은 목적지를 **생성하거나 0바이트로 자른다.** 세션은 장치당 하나뿐이다. 같은 경로로 다시
BEGIN 하면 그 세션을 버리고 처음부터 다시 시작한다 (끊긴 전송의 재시작). 다른 경로로 BEGIN
하면 `ERR_TX_BUSY` — 열려 있는 전송을 조용히 잃어버리게 두지 않는다.

### 3.4 `CMD_WRITE_FILE_CHUNK = 0x27`

**요청**

```
0       2         path_len   u16
2       path_len  path       bytes
2+N     4         offset     u32     이 청크가 들어갈 오프셋 (LE)
6+N     2         data_len   u16
8+N     data_len  data       bytes   raw, 내부 NUL 허용
```

**응답**

```
0       2         path_len   u16
2       path_len  path       bytes
2+N     4         offset     u32     받아들인 오프셋 (요청값 그대로)
```

거절 사유:

| 조건 | 코드 |
|------|------|
| payload 길이 불일치, 또는 프레임이 4096 초과 | `ERR_INVALID_INPUT (0x01)` |
| BEGIN 이 선행되지 않음 | `ERR_INVALID_PARAM (0x03)` |
| 경로가 세션의 경로와 다름 | `ERR_INVALID_PARAM (0x03)` |
| `offset != 지금까지 받은 바이트 수` (연속되지 않음) | `ERR_INVALID_PARAM (0x03)` |
| `offset + data_len > total_size` | `ERR_INVALID_PARAM (0x03)` |

청크는 **연속**이어야 한다. 임의 순서 쓰기를 허용하지 않는 이유는, 그러면 장치가 어디까지
채워졌는지를 따로 기록해야 하고 COMMIT 의 CRC 가 "구멍 난 파일" 을 통과시킬 여지가 생기기
때문이다. 연속 규칙이면 받은 바이트 수 하나로 충분하다.

### 3.5 `CMD_WRITE_FILE_COMMIT = 0x28`

**요청**

```
0       2         path_len   u16
2       path_len  path       bytes
```

**응답**

```
0       2         path_len   u16
2       path_len  path       bytes
2+N     1         match      u8     1 = 일치, 0 = 불일치
3+N     4         device_crc32 u32  장치가 실제로 저장한 바이트의 CRC32 (LE)
```

장치는 **실제로 저장된 바이트**를 CRC32 해서 BEGIN 이 선언한 `expected_crc32` 와 비교한다.

* **일치**: 파일이 남고 세션이 닫힌다. `match = 1`.
* **불일치**: **부분 파일을 삭제하고** 세션을 닫는다. `match = 0`. 짧게 끝난 전송
  (`받은 바이트 < total_size`)도 CRC 가 어긋나므로 같은 경로로 처리된다 — 별도 규칙이 필요
  없다.

세션이 없거나 경로가 다르면 `ERR_INVALID_PARAM (0x03)`.

`match = 0` 은 **성공이 아니다.** 호스트는 "파일이 저장되었다" 고 말하면 안 된다.

---

## 4. 목록 (`CMD_GET_FILES 0x20`, 변경 없음)

목록은 기존 `0x20` 그대로 쓴다. ACC 가 `is_directory == false` 이고 경로가 `Motion/` 아래인
항목만 걸러낸다. 걸러내기는 호스트 쪽 일이며 장치는 전체 트리를 그대로 보낸다.

카드가 커져서 목록 응답이 4096 을 넘으면 장치는 기존 **`ERR_RESPONSE_TOO_LARGE (0x06)`** 를
보낸다. ACC 는 그 오류를 그대로 올린다 — **새 코드에서 조용히 잘라내지 않는다.** 잘린 목록은
"Motion 폴더에 파일이 없다" 와 구별할 수 없고, 그 혼동이 사용자가 덮어쓰기를 판단하는 근거를
망친다.

---

## 5. 파싱 엄격성 — 기존 경로와 다른 점

`acc-protocol` 의 기존 디코더들은 **관대하다**: 잘린 payload 를 오류로 만들지 않고 빈 필드로
흘려보낸다. 장치가 잘린 프레임에도 `BIN_STATUS_OK` 를 붙여 보내기 때문에 생긴 의도적인 선택이고,
`0x20`–`0x23` 에서는 그대로 유지된다.

**새 opcode 의 디코더는 엄격하다** (`Option` / `Result` 반환). 이유는 이 경로에서는 관대함이
데이터 손상이 되기 때문이다 — 잘린 청크 응답을 "빈 청크" 로 읽으면 조립된 파일에 소리 없이
구멍이 생긴다. 엄격한 파싱이 1차 방어선이고, 전구간 CRC32 가 2차 방어선이다.

---

## 6. ACC 쪽 구성

| 위치 | 내용 |
|------|------|
| `crates/acc-protocol/src/crc32.rs` | ISO-HDLC CRC32 (ACC·VD 공용) |
| `crates/acc-protocol/src/motion.rs` | 크기 상한, `Motion/` 경로 규칙, 청크 크기 상한 |
| `crates/acc-protocol/src/proto.rs` | `BinaryCommand` 에 다섯 변종 추가 |
| `crates/acc-protocol/src/serializer.rs` | `encode_read_file_chunk` 외 4개 |
| `crates/acc-protocol/src/deserializer.rs` | 대응 디코더 (엄격) |
| `src/commands/motion_files.rs` | Tauri 명령 3개 |

Tauri 명령:

| 명령 | 하는 일 |
|------|---------|
| `device_list_motion_files` | `GET_FILES` → `Motion/` 파일만, `(name, size, path)` |
| `device_pull_motion_file` | `0x24` 반복 조립 → 호스트 CRC32 → `0x25` 비교 → 바이트 + 두 CRC + 일치 여부 |
| `device_push_motion_file` | `0x26` → `0x27` 반복 → `0x28` → `match` + 두 CRC |

### 5.1 `FileSaveGuard` 는 push 에 걸리지 않는다

`device_save_file` 의 저장 토큰(`docs/migration-plan.md` R2)은 **읽기-수정-쓰기** 위험을 막는
장치다: 잘려서 읽힌 내용을 편집기가 장치에 다시 써서 원본을 날리는 사고(릴리즈 1.1.17.0)가
그것이었다. `device_push_motion_file` 에는 그 구조가 없다 — 올리는 내용의 원본은 호스트 파일
이고, 장치에서 읽어온 것을 되쓰지 않는다. 대신 전구간 CRC32 가 결과를 검증하고,
`match = 0` 이면 장치가 부분 파일을 지운다.

기존 텍스트 편집기 경로(`0x21`/`0x22`/`0x23` + 저장 토큰)는 **한 줄도 바뀌지 않는다.**

---

## 7. VD 쪽

VD(`../vd`)가 `0x24`–`0x29` 을 가상 SD 카드 위에서 처리한다. `crates/vd-core/src/sd.rs` 의
`SdCard` 가 바이트 저장소가 되고(내부 NUL 과 2048 초과를 담기 위해), `crates/vd-core/src/device.rs`
가 핸들러와 장치당 쓰기 세션 하나를 들고 있다. 각 장치는 `Motion/` 아래에 최소 두 개의 파일을
가지고 시작한다. `docs/motion-file-transfer.md` (VD) 에 같은 내용이 적혀 있다.

`handle_get_file` / `handle_save_file` / `handle_verify_file` 의 동작은 그대로다.
`Media/` 와 `motionDataCount` 규칙(`media/mt_*.csv`)도 그대로다.

---

## 8. 링크 복구 — 미래의 STM32 계약

지금 재시도를 실제로 구현하고 쓰는 쪽은 ACC(`src/commands/motion_files.rs`, 그리고 §8.2 의
송신 측 DONE 기한은 `crates/acc-link` + `crates/acc-xbee`)뿐이다. 이 절은 그 동작을
**STM32 가 `0x24`–`0x28` 을 구현할 때 지켜야 할 계약**으로 적어 둔다. 결정 근거는
`docs/link-recovery.md`.

### 8.1 재시도 트리거

* 재시도는 **침묵**(`send_binary_query` 가 `Ok(None)` 을 돌려줌 — 기존 응답 창 안에 아무
  프레임도 오지 않음)에만 걸린다.
* `Err`(링크 자체의 실패)는 재시도하지 않는다 — 그 즉시 실패로 끝난다.
* **어떤 응답 프레임이든** 재시도를 멈춘다 — `OK` 든 어떤 `ERR_*` 든 상관없다. 장치가 뭐라고
  답했는지와 무관하게, 답을 했다는 사실 자체가 stop-and-wait 를 만족시킨다.
* 거절 프레임의 `cmd` 는 요청한 opcode 가 아니라 **`CMD_ERROR (0xFF)`** 다 — 펌웨어는
  `SendBinaryResponse(ctx, tar_id, (uint8_t)CMD_ERROR, ...)` 로 답하고 VD 도 그대로 따른다.
  그래서 상관 키 `(장치 id, cmd)` 로는 걸리지 않으므로, ACC 의 상관기는 **같은 장치에서 온
  `0xFF` 프레임을 그 장치에 떠 있는 `0x24`–`0x29` 대기자에 맞춰 준다**
  (`crates/acc-xbee/src/correlation.rs`). 이것은 침묵이 아니라 응답이다 — 재시도는 걸리지 않고
  (`retries` 가 0 인 채로) 장치가 보낸 `ERR_*` 문장이 그대로 UI 에 올라간다. `PING` 이 아닌 다른
  조회·저장 명령도 같은 방식으로 맞춘다(`docs/device-version.md` §4).
* 재시도는 기존 응답 창(현재 타임아웃)이 다 지난 뒤에만 시작된다. 프래그먼트 단위
  selective-repeat NACK(30바이트 payload, 기존 opcode, CRC32 ISO-HDLC)은 바뀌지 않는다 —
  누락된 프래그먼트는 지금처럼 RX 세션이 열려 있을 때만 NACK 된다.

### 8.2 송신 측 DONE 기한 — 두 패킷 간격

> push 는 신뢰도 단계에 따라 이 기한을 더 길게 잡는다(2단계 2000 ms ~ 5단계 4000 ms, §10). 아래의
> 1000 ms 는 pull 과 push 1단계의 값이다. 장치 쪽 계약은 달라지지 않는다.

ACC 의 **송신기**는 마지막 프래그먼트를 내보낸 뒤 **`FRAG_TIMEOUT_MS * 2` = 1000 ms** 동안
DONE 도 NACK 도 오지 않으면 그 전송을 포기한다. `Src/fragment_tx.c` 의
`now - session->last_send_tick > FRAG_TIMEOUT_MS * 2` 와 **같은 비교**이고, VD 의
`vd_link::DONE_TIMEOUT_MS` 와 **같은 값**이다. STM32 가 `0x24`–`0x28` 을 구현할 때 이미 가진
동작이므로 새로 만들 것은 없다 — 이 절은 **ACC 도 같은 시계를 쓴다**는 사실을 계약으로 적어
둔다.

* **엄격한 `>`**: 기한에 **정확히** 도착한 DONE 은 유효하다.
* 시계는 **마지막 프래그먼트가 나간 순간**부터 재고, **NACK 재전송마다 다시 시작**한다.
* 2 인터벌 기한은 모션 opcode 와 fire-and-forget 명령에만 걸린다. 조회·저장 명령은 3 초다
  (`docs/link-recovery.md` §3.1).
* **왜 중요한가**: 단일 프래그먼트 요청이 공중에서 사라지면 장치에는 RX 세션이 없어 NACK 할
  것도 DONE 할 것도 없다. 이 기한이 없으면 ACC 는 시도 하나에 30 초를 쓰고, §8.1 의 재시도는
  그동안 시작조차 못 한다. 근거와 수치는 `docs/link-recovery.md` §3.1.

### 8.3 `0x24` / `0x27` 응답의 offset 에코는 중복을 가려내는 데 쓰인다

재시도 때문에 **같은 명령에 답이 둘** 생길 수 있다. 호스트는 `(device, cmd)` 로만 응답을
짝짓기 때문에, 지난 시도의 늦은 답이 **다음 청크**의 질의에 걸릴 수 있다. 그래서 ACC 는
`0x24`/`0x27` 응답이 에코한 offset 을 보고, **요청한 값보다 작으면** 이미 받아들인 답의
중복으로 보아 버리고 계속 기다린다. **같으면** 받아들이고, **크면** 지금처럼 장치 결함으로
실패시킨다.

장치가 추가로 할 일은 **없다** — 이미 §8.6 이 요구하는 "중복에는 에코된 offset 과 함께 OK"
가 전부다. 이 절은 그 에코가 **호스트 쪽에서 무엇에 쓰이는지**를 적어 둔 것이고, 따라서
`0x24`/`0x27` 응답은 **반드시 요청받은 offset 을 그대로 에코해야 한다**.

### 8.4 시도 횟수와 지연

pull 과 push 1단계의 모션 명령은 최대 다섯 번 시도된다(최초 1회 + 재시도 4회). push 의 다른
단계는 6·8·10·12회이고, 다섯 번째 지연부터는 계속 4000 ms 다(§10). 재시도 1·2·3·4번째 앞의 지연은
각각 500 / 1000 / 2000 / 4000 ms 다. 재전송하는 쪽은 ACC 뿐이다 — 장치는 스스로 재전송하지
않고, 중복으로 들어온 요청에 **멱등하게** 답하기만 한다(§8.6, §8.7).

ACC 는 재전송하기 전과 지연 중(100 ms 간격)에 사용자 취소와 정지·전원 명령을 본다. 있으면
재전송을 그만두고 전송을 **취소**로 끝낸다(§9.5, §9.6). 이미 나간 시도 하나는 끝까지
기다린다. **마지막 청크, COMMIT, 0바이트 파일의 BEGIN** 은 중단하지 않고 끝까지 재시도한다.

### 8.5 포기 시 정리 — abort COMMIT

> `0x29` 를 지원하지 않는 장치에만 적용한다. 지원하는 장치에는 abort 를 보내지 않는다(§11.5).

* BEGIN(`0x26`) 또는 CHUNK(`0x27`) 에서 포기하면, ACC 는 같은 경로로 abort
  `CMD_WRITE_FILE_COMMIT (0x28)` 를 **최대 2번** 보낸다(첫 응답에서 멈춤. 취소나 정지·전원 명령이
  기다리고 있으면 1번만 보낸다. 마지막 청크와 0바이트 BEGIN 은 그래도 2번이다). 목적은 장치가 열어 둔
  세션을 닫고 부분 파일을 지우게 하는 것이지만, abort 는 평범한 COMMIT 이라(§9.5) 장치가 이미
  **모든 바이트**를 갖고 있으면(마지막 청크는 도착했고 ACK 만 유실, 또는 0바이트 파일) CRC 가
  일치해 파일을 **저장한다.** 그래서 보고는 abort 의 응답으로 정한다
  (`acc_protocol::motion::push_give_up_verdict`):

  | 포기 지점 | abort 응답 | 보고 |
  |---|---|---|
  | 어디서든 | 같은 경로, `match = 1`, `device_crc32` = 호스트 CRC32 | **저장됨(장치 확인)** — 성공 |
  | 어디서든 | 같은 경로, `match = 1`, CRC 다름 | 저장 여부 확인 안 됨 |
  | 마지막 청크 / 0바이트 BEGIN | 없음 · `ERR_*` · 잘못된 형식 · `match = 0` | 저장 여부 확인 안 됨 (COMMIT 포기와 같은 문구) |
  | 중간 청크 / 비어 있지 않은 파일의 BEGIN | 없음 · `ERR_*` · 잘못된 형식 · `match = 0` | 실패, 저장 안 됨 (버퍼가 확실히 모자람) |

  사용자 취소(§9.5)는 버퍼가 모자란 지점에서만 받아들이므로 응답을 보지 않고 "저장 안 됨" 이다.
  마지막 시도 중에 들어온 취소는 중단할 재전송이 없으므로 위 표의 포기로 보고한다.
* COMMIT(`0x28`) 자체에서 포기하면 **더 이상 아무것도 보내지 않는다** — 그 시점에는 장치가
  이미 파일을 저장했을 수도 있어서, 더 손대면 안 된다.

### 8.6 `0x27` 중복 규칙 (장치가 구현해야 함)

그 경로로 세션이 열려 있고, 들어온 청크가 `offset + data_len == received`(지금까지 받은
바이트 수와 정확히 맞아떨어지는, 즉 `offset < received` 인 과거 청크의 재전송)이면: `OK` 로
답하고 그 `offset` 을 그대로 돌려주되, 아무것도 추가로 쓰지 않는다. 그 외의 연속되지 않는
모든 offset 은 지금처럼 `ERR_INVALID_PARAM` 이다.

### 8.7 `0x28` 중복 규칙 (장치가 구현해야 함)

장치는 **마지막 COMMIT 결과**(경로, `match`, 장치 CRC32)를 기억해 둔다. 세션이 없는 상태에서
같은 경로로 COMMIT 이 다시 오면, 기억해 둔 그 결과를 그대로 답한다. 그 외의(세션이 없고
경로도 다른) COMMIT 은 지금처럼 `ERR_INVALID_PARAM` 이다.

### 8.8 `0x24` / `0x25` 는 그대로 순수 읽기다

둘 다 순수 읽기라서, 같은 요청을 다시 보내는 데 중복 처리가 필요 없다 — 몇 번을 보내도 같은
답이 돌아온다.

### 8.9 180초 쓰기 세션 비활성 폐기

> `0x29` 를 지원하는 장치는 세션만 닫고 받은 부분은 보관한다(§11.4).

장치가 쓰기 세션을 연 채로 180초 동안 `CMD_WRITE_FILE_CHUNK` 도 `CMD_WRITE_FILE_COMMIT` 도
하나도 받지 못하면, 목적지 파일을 지우고 세션을 비운다 — 끊긴 전송이 부분 파일이나 잠긴
세션을 영원히 남기지 않는다.

### 8.10 RX 세션 슬롯이 하나뿐인 보드에서의 재전송 (알려진 제약)

레퍼런스 펌웨어는 `FRAG_MAX_RX_SESSIONS = 1`(`Inc/fragment_protocol.h`)이고, 그 하나가
덜 끝난 세션으로 차 있는 동안 들어온 프래그먼트는 `"No free RX session slots"` 를 찍고
**버린다**(`Src/fragment_rx.c`). 그 슬롯이 비는 데에는 NACK 라운드 최대 10회 × 500 ms,
아니면 세션 수명 30 초가 걸린다.

ACC 의 재전송은 **새 `msg_id`** 로 나가므로, 진짜 보드에서는 묵은 세션이 비기 전까지 재전송이
거부될 수 있다. 이것은 **설계상 감수하는 것**이다: stop-and-wait 의 500→4000 ms 백오프와 5회
이상의 시도(§10)가 그 시간을 덮는다. VD 의 동작이 아니며(`acc-link` 는 RX 세션을 여럿 허용한다), 이번
결정에서 바뀌는 것도 없다 — 보드에서 "재전송이 한동안 먹히지 않는" 모습을 보게 되면 그
원인이 여기라는 기록이다.

### 8.11 바뀌지 않는 것

이 절에서 바뀌는 것은 ACC 의 재시도·정리 동작, ACC 송신기가 DONE 을 포기하는 **시점**(§8.2),
그리고 장치가 구현해야 할 멱등성뿐이다. 다음은 전부 그대로다: 2MB
상한(`MAX_MOTION_FILE_BYTES`), 30바이트 프래그먼트 payload, CRC32 ISO-HDLC, "일치해야만
COMMIT", "불일치 시 부분 파일 삭제", `Motion/`-전용 쓰기, 그리고 `0x20`–`0x23`.
`FRAGMENT_TIMEOUT_MS`(500 ms)도, `SESSION_TIMEOUT_MS`(30 s) 자체도 값이 바뀌지 않았다 —
§8.2 는 모션 opcode에서 **어느 쪽을 쓰는지**만 바꾼다.

결정 근거: `docs/link-recovery.md`.

---

## 9. 전송 진행 표시와 취소 (Motion 탭)

stage 3. **전선 위에서 바뀌는 것은 아무것도 없다** — opcode 도, payload 레이아웃도, 장치가
구현해야 할 규칙도 §3–§8 그대로다. 여기서 더해지는 것은 호스트 쪽 두 가지뿐이다: 진행
이벤트 하나와 취소 명령 하나.

### 9.1 `motion://transfer-progress`

`device_pull_motion_file` / `device_push_motion_file` 가 **청크 하나가 응답될 때마다** 내보낸다.
전송 시작 시점에도 한 번 나가서, UI 가 첫 프레임부터 바를 그릴 수 있다.

| 필드 | 타입 | 내용 |
|------|------|------|
| `deviceId` | `i32` | 이 전송의 대상 장치 |
| `path` | `string` | 이 전송의 경로 |
| `transferredBytes` | `u32` | 상대가 가진 것이 확인된 바이트 수. 이어받은 push 는 `resumedFromBytes` 에서 시작한다 |
| `resumedFromBytes` | `u32` | 이 전송이 시작한 위치. 이어받은 push 만 0 이 아니다. 속도와 ETA 는 여기서부터 센다 |
| `totalBytes` | `u32?` | 전체 크기. 모르면 `null` (§9.2) |
| `retries` | `u32` | **이 전송의** 명령 재전송 횟수 (§9.3) |

`transferredBytes` 는 **실제 바이트**다 — pull 은 조립된 청크 데이터, push 는 장치가 ack 한
청크 데이터. 경과 시간에서 끌어낸 값이 **아니다.** 멈춘 전송은 멈춘 바를 보여야 하고, 타이머로
그린 바는 그걸 못 한다. 속도와 남은 시간(ETA)도 이 숫자의 연속된 값과 그 도착 시각에서
파생된다 — 따로 보고되지 않는다.

### 9.2 pull 은 끝나기 전까지 전체 크기를 모른다

`CMD_READ_FILE_CHUNK (0x24)` 는 파일 길이를 **말하지 않는다** (§3.1). 그래서 pull 의
`totalBytes` 는 EOF 청크가 올 때까지 `null` 이고, 그때 조립된 길이로 채워진다. 그 사이 UI 는
`device_list_motion_files` 가 그 행에 대해 보고한 크기를 분모로 쓴다 — 장치가 보고한 실제
숫자이지, 지어낸 값이 아니다. push 는 호스트 버퍼 길이를 처음부터 알므로 첫 이벤트부터 채워
보낸다.

여기서 크기를 알아내려고 **새 opcode 를 만들지 않는다.** 목록이 이미 그 숫자를 들고 있다.

### 9.3 재시도 횟수는 전송당이다

`retries` 는 §8.1 의 stop-and-wait **명령 재전송**을 하나당 하나씩 센다. 한 번에 응답된 명령은
0 을 더하고, n 번 시도하고 포기한 명령은 n − 1 을 더한다. 한 전송 안의 모든 명령
(BEGIN·CHUNK·COMMIT, 또는 청크 읽기들과 CRC32)이 **같은 카운터**에 누적되고, 그 카운터는 전송이
시작될 때마다 0 에서 다시 시작한다 — 누적 수명 카운터가 아니다.

**프래그먼트 NACK 재전송은 더하지 않는다.** 그것은 `send_binary_query` 아래 `acc-link` 계층의
일이고, §8.1 과 `docs/link-recovery.md` §3 이 두 계층을 분리해 둔 그대로다. 올려 세려면
`acc-link` 를 관통하는 배관이 필요하고, 같은 숫자에 섞으면 "프래그먼트 몇 개가 NACK 된 뒤 명령
전체가 재전송된" 경우를 두 번 세게 된다.

### 9.4 `device_cancel_motion_transfer`

진행 중인 전송 하나를 멈춘다. **기존 세 명령의 이름은 바뀌지 않는다** —
`device_list_motion_files` / `device_pull_motion_file` / `device_push_motion_file` 그대로이고,
이것이 네 번째로 추가된다.

| 상황 | 답 |
|------|-----|
| 전송 중 | `cancelled: true` |
| 전송 없음 | `cancelled: false`, `"No motion file transfer is in progress."` |

* **`Result` 가 아니라 DTO 를 직접 돌려준다.** 그래서 "할 일이 없었다" 가 오류가 될 수 **구조적
  으로** 없다. 전송이 마지막 진행 이벤트와 클릭 사이에 끝났는지를 UI 는 알 수 없으므로, 그
  경우는 정상이지 예외가 아니다.
* **멱등하다.** 같은 전송 중에 두 번 눌러도 같은 no-op 이다.
* 취소 자체는 성공을 보고하지 않는다. 결과를 보고하는 것은 전송 명령이고, 취소된 전송은 **항상**
  `success: false` + `cancelled: true` 로 끝난다.
* 이 명령은 **`AppState::live_serial` 을 잡지 않는다.** pull/push 가 전송 내내 그 잠금을 쥐고
  있으므로, 같은 잠금을 잡아야 하는 취소는 멈추려던 전송이 끝난 **뒤에야** 실행될 수 있다.
  원자 플래그 두 개면 잠금이 필요 없다.

### 9.5 push 취소 — 취소를 받아들이는 지점이 안전장치다

> `0x29` 를 지원하지 않는 장치의 규칙이다. 지원하는 장치에는 §11.5 가 적용된다.

abort COMMIT 은 **평범한 COMMIT 이다**: 장치는 버퍼에 담긴 것을 CRC32 해서 BEGIN 이 선언한
`expected_crc32` 와 비교한다(§3.5). 그래서 **언제 취소를 받아들이느냐가 결과를 결정한다.**

* 버퍼가 `total_size` 에 **못 미치면** 두 CRC 는 어긋나고, 장치는 부분 파일을 지우고 세션을
  놓는다. 취소가 원하는 정리다.
* 모든 바이트가 이미 들어갔으면 두 CRC 는 **일치하고**, 같은 abort COMMIT 이 파일을 **저장한다.**

따라서 `device_push_motion_file` 은 BEGIN 을 보낸 뒤에는 **버퍼가 확실히 모자란 곳에서만**
취소를 본다: 청크 루프의 맨 위(보내려는 청크가 아직 안 나갔다), 그리고 BEGIN 과 마지막이 아닌
청크의 재시도 사이(§8.4). **마지막 청크의 재시도, COMMIT 의 재시도, 그 사이에는 취소 검사가
없다.** 거기에 검사를 넣으면 동작이 정확히 뒤집힌다.

| 취소 시점 | 보낸 것 | 결과 |
|---|---|---|
| BEGIN 전 | 없음 | 세션도 파일도 없음. abort 불필요 |
| BEGIN 재시도, 청크 루프 안(마지막이 아닌 청크의 재시도 포함) | abort `CMD_WRITE_FILE_COMMIT` 1번, 답 무시 | 부분 파일 삭제, 세션 해제, **저장 안 됨** |
| 마지막 청크를 내보낸 이후 | — | 취소 지점 없음. 전송이 끝나고 장치가 실제로 한 일을 보고 |

0바이트 push 는 청크 루프에 **들어가지 않고** BEGIN 재시도도 중단하지 않으므로, BEGIN 이후 취소
지점이 아예 없다 — 이 함정에 걸릴 수 없다.

abort 를 1번만 보내므로 그것이 유실되면 장치에 세션이 남는다. 다음 BEGIN 이나 180초
비활성 폐기(§8.9)가 정리한다.

### 9.6 pull 취소 — 호스트 쪽만으로 충분하다

`0x24` / `0x25` 는 순수 읽기이고 그 뒤에 세션이 없다(§8.8). 장치에는 **되돌릴 임시 버퍼가 없다.**
그래서 pull 취소는 호스트가 조립 중이던 `bytes` 를 버리는 것이 **정리의 전부**이고, 장치 쪽 읽기
abort 프로토콜을 **새로 만들지 않는다.**

청크 읽기와 CRC32 질의의 재시도도 같은 규칙으로 중단한다(§8.4).

취소된 pull 은 `success: false`, `crc_matches: false`, `bytes` 비움으로 끝난다. Motion 탭은
`crcMatches` 일 때만 파일을 디스크에 쓰므로, 취소된 pull 이 반쯤 조립된 파일을 저장하는 경로는
없다.

### 9.7 장치가 들고 있던 것을 버리는 두 가지 길

> `0x29` 를 지원하지 않는 장치의 규칙이다. 지원하는 장치에는 §11.4 가 적용된다.

ACC 가 push 하고 장치가 임시 버퍼에 받는 중일 때, 그 버퍼가 사라지는 경우는 둘뿐이다.

1. **abort 패킷** — 같은 경로의 `CMD_WRITE_FILE_COMMIT`. §8.5 의 포기와 §9.5 의 사용자 취소가
   **같은 패킷**을 쓴다. 장치에 새 처리가 필요 없는 이유다.
2. **비활성 폐기** — §8.9 의 **180초**. 이미 계약에 있는 허용치 그대로이며, **두 번째 타임아웃을
   만들지 않는다.**

둘 다 목적지 파일을 지우고 세션을 놓는다. 어느 쪽으로도 **장치에 파일이 남지 않는다.**

### 9.8 전송을 시작하는 쪽은 ACC 뿐이다

download 도 upload 도 **ACC 에서만** 시작된다. VD 는 이 교환에서 장치 역할이고, 장치는 전송을
개시하지 않는다 — VD 에 파일을 보내거나 받게 하는 컨트롤은 **추가하지 않는다.** VD 의 명령
목록이 그 경계이고, `crates/vd-ui/tests/json_contract.rs` 가 그 목록을 통째로 고정한다.

### 9.9 구현 위치

| 위치 | 내용 |
|------|------|
| `src/commands/motion_files.rs` | `MotionTransferControl`, `TransferSlot`, `TransferProgress`, `device_cancel_motion_transfer`, 취소 지점 |
| `src/events.rs` | `MOTION_TRANSFER_PROGRESS` |
| `src/state.rs` | `AppState::motion_transfer` (`live_serial` 과 **별도**) |
| `src/routes/device-detail/MotionTab/transferProgress.ts` | 비율·속도·ETA 순수 계산 |
| `src/routes/device-detail/MotionTab/MotionTab.tsx` | 전송 패널 (진행 바, 속도, 남은 시간, 재시도, 취소) |
| `src/i18n/{ko,en}.json` | `DeviceDetail_MotionTransfer*` |

---

## 10. 전송 신뢰도 단계 (push)

무선이 나쁠 때 시간을 더 들여 성공률을 높이는 정도를 사용자가 정한다. Motion 탭의 슬라이더가 단계를
고르고, `device_push_motion_file` 의 `reliability` 가 그 단계를 엔진에 넘긴다. 값이 없으면 2단계다
(휴대폰 업로드도 2단계다). 정의는 `crates/acc-xbee/src/push_profile.rs` 의 `PROFILES` 한 곳뿐이고,
화면의 숫자는 `device_motion_push_plans` 가 같은 표에서 읽어 준다.

**장치 펌웨어 업데이트가 아니다.** ACC 와 VD 에는 부트로더·OTA 경로가 없다. 장치로 큰 데이터를 보내는
무선 경로는 이 push 하나다.

### 10.1 단계

| 단계 | 화면 이름 | 청크 데이터 | 프래그먼트 간격 하한 | DONE 대기 | 응답 대기 하한 | 명령당 시도 |
|---|---|---|---|---|---|---|
| 1 | 빠름 | 프레임 상한(§2.2, 약 4 KB, 137개) | 없음 | 1000 ms | 사용자 설정 | 5 |
| **2 (기본)** | 균형 | 2048 (70개) | 30 ms | 2000 ms | 2000 ms | 6 |
| 3 | 신중 | 1024 (36개) | 35 ms | 2500 ms | 2000 ms | 8 |
| 4 | 안전 | 512 (19개) | 45 ms | 3000 ms | 2500 ms | 10 |
| 5 | 매우 열악한 무선용 | 256 (10개) | 60 ms | 4000 ms | 3000 ms | 12 |

* 1단계는 단계가 생기기 전의 엔진과 같다.
* 간격과 응답 대기는 **하한**이다. 기존 간격 표(10/15/20/30 ms)나 사용자 설정이 더 길면 그쪽을 쓴다.
* 간격 하한은 **broadcast 와 TX Status 가 오지 않는 무선기**에만 쓴다. 유니캐스트는 앞 조각의 전달 보고를
  받고 다음 조각을 보내므로(§12) 모든 단계가 같은 속도로 보낸다. 단계 차이는 청크 크기와 대기 시간에 남는다.
* 청크가 작을수록 잘 버티는 이유: 수신자는 한 NACK 에 빈자리를 21개까지, 라운드를 10회까지만 알린다.
  137개짜리 청크는 손실 20 % 에서 이미 27개가 비어 이 예산을 넘기기 쉽다.
* 설정은 **그 push 에만** 걸린다. 다음 명령은 기본값으로 돌아가고, 정지·전원 명령이나 취소로 끝나는
  push 는 abort COMMIT(§8.5) 전에 기본값으로 되돌려 Stop 을 더 늦추지 않는다.

### 10.2 예상 시간과 예상 성공률

`estimate_push` 가 계산한다. **측정값이 아니라 가정에서 나온 추정치**이고, 화면도 그렇게 적는다.

* 가정: RF 프레임이 양방향 모두 독립적으로 같은 비율(0·20·30 %)로 사라진다. 무선 지연은 20 ms 다.
* 손실 0 % 는 유니캐스트와 TX Status(§12)로, 20·30 % 는 broadcast 와 간격 하한으로 계산한다. 유니캐스트가
  자꾸 실패하면 broadcast 로 물러서기 때문이다. 유니캐스트 조각 하나는 UART 5.5 ms, 무선 21 ms(가정),
  TX Status 1 ms 를 더해 약 27.5 ms 다. 21 ms 는 VD 의 모형과 같은 값이고 실제 XBee 로 재지 않았다.
* UART: 115200 8N1 에서 바이트당 10비트. API 2 의 이스케이프와 프레임 헤더를 포함하면 가득 찬
  프래그먼트 하나가 약 63 바이트, 5.55 ms 다.
* 시도 하나의 성공률은 (빈 프래그먼트 수, 쓴 NACK 수) 상태를 따라가며 구한다. 명령 성공률은
  1 − (1 − P시도)^시도수, 전송 성공률은 BEGIN · 모든 CHUNK · COMMIT 의 곱이다.
* 시간은 **성공했을 때의** 기댓값이다. 백오프와 재전송을 포함한다.
* 한계: 실제 손실은 몰려서 온다. 몰린 손실에서는 결과가 추정보다 나쁠 수 있다.

### 10.3 VD 로 잰 값

실제 엔진과 `vd-serve` 를 가상 시간으로 붙이고, 64 KB 파일을 조건마다 시드 40개로 보냈다.
칸은 **저장 성공 수 / 40 · 성공한 전송의 평균 시간 · 전송당 평균 명령 재전송**이다.

| 무선 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| 정상 | 62 s · 0 | 63 s · 0 | 65 s · 0 | 69 s · 0 | 75 s · 0 |
| 나쁨: 손실 20 %, 손상 1 %, 잘림 0.5 %, CCA 2 %, 지터 40 ms | 5 · 298 s · 11.7 | 40 · 276 s · 15.5 | 40 · 365 s · 25.5 | 40 · 524 s · 39.5 | 40 · 816 s · 70.0 |
| 매우 나쁨: 30 %, 2 %, 1 %, 3 %, 60 ms | 0 · – · 6.5 | 14 · 539 s · 24.9 | 29 · 764 s · 54.9 | 40 · 1047 s · 80.9 | 40 · 1631 s · 130.6 |
| 끊김: 손실 10 %, 평균 15초마다 3초 두절 | 26 · 207 s · 12.5 | 39 · 191 s · 11.9 | 40 · 227 s · 17.5 | 40 · 304 s · 25.9 | 40 · 457 s · 40.2 |
| 혼잡: 손실 5 %, 프레임당 40 ms, 대기 6개 | 12 · 263 s · 13.0 | 40 · 125 s · 2.2 | 40 · 139 s · 4.0 | 40 · 194 s · 7.9 | 40 · 276 s · 13.4 |

실패한 전송이 저장됐다고 보고된 적은 없고, 성공한 전송은 모두 장치의 CRC32 가 일치했다.

손실이 있는 줄은 무선기가 스스로 다시 보내지 않는 경우(VD 기본값 `mac:0`)라 유니캐스트의 이득이 없다.
실제 모듈은 응답받지 못한 유니캐스트를 스스로 다시 보내며(`RR`), 그 경우는 §12.4 에 있다.

추정이 가정하는 것과 같은 고른 손실에서는 다음과 같다. 시간은 약 10 % 안에서 맞는다.

| 단계 | 20 % 추정 | 20 % 측정 | 30 % 추정 | 30 % 측정 |
|---|---|---|---|---|
| 1 | 44 % · 243 s | 19/40 · 249 s | <1 % | 0/40 |
| 2 | 98.9 % · 237 s | 39/40 · 222 s | 67 % | 27/40 |
| 3 | 99.9 % · 325 s | 40/40 · 306 s | 90.5 % | 37/40 |
| 4 | >99.9 % · 471 s | 40/40 · 452 s | 99.6 % | 40/40 |
| 5 | >99.9 % · 734 s | 40/40 · 710 s | 99.9 % | 40/40 |

**재지 못한 것**: 실제 XBee 와 STM32. 펌웨어에는 아직 `0x24`–`0x28` 이 없고, VD 의 무선은 모형이다.
특히 RX 세션이 하나뿐인 보드(§8.10)에서는 재전송이 VD 에서보다 덜 먹힐 수 있다.

### 10.4 다시 재는 법

```text
(vd)  cargo build --release -p vd-serve
(acc) ACC_VD_SERVE=<vd>/target/release/vd-serve cargo test -p animatronics-control-center --lib radio_tests
(acc) ACC_VD_SERVE=... cargo test -p animatronics-control-center --lib radio_tests -- --ignored --nocapture
```

둘째 줄은 짧은 회귀 시험, 셋째 줄은 위의 표 전체다. `ACC_VD_SERVE` 가 없으면 VD 가 필요한 시험은
건너뛰었다고 적고 지나간다.

### 10.5 구현 위치

| 위치 | 내용 |
|------|------|
| `crates/acc-xbee/src/push_profile.rs` | 단계 표, `ExchangeTuning`, 추정기 |
| `crates/acc-xbee/src/{serial,service}.rs` | 간격 하한과 DONE 대기를 실제 송신에 적용, 유니캐스트와 TX Status(§12) |
| `src/commands/motion_files.rs` | `reliability` 인자, 청크 크기·시도 횟수·백오프, `device_motion_push_plans` |
| `src/commands/motion_push_radio_tests.rs` | ACC ↔ VD 종단 시험 |
| `src/routes/device-detail/MotionTab/PushReliability.tsx` | 슬라이더, 추정표, 설정 표 |
| `src/i18n/{ko,en,zh}.json` | `DeviceDetail_MotionReliability*` |

---

## 11. 이어받기 (`CMD_WRITE_FILE_RESUME = 0x29`)

끊긴 push 를 이어 보낸다. 두 가지를 지킨다.

1. **ACC 는 이어받을지 사용자에게 묻고, 대답을 듣기 전에는 아무것도 보내지 않는다.**
2. **장치는 처음부터 받는지 이어받는지 안다.** `0x26` BEGIN 은 항상 0 부터이고, `0x29` op 1 은 항상
   `resume_offset` 부터다. 세션을 여는 다른 길은 없다.

바이트 배치·상태·오류는 `protocols/binary-protocol-spec.md` §4.13 이 정한다. `0x26`–`0x28` 의 형식과
프로토콜 버전 번호는 바뀌지 않았다.

### 11.1 흐름

```
ACC                                              장치
 │ 0x29 op 0 (path, size, crc)  ───────────────▶ │  읽기만 한다
 │ ◀─────────────── state, offset, prefix, held  │
 │                                               │
 │ state 0 ──────────────▶ 0x26 BEGIN …          │  0 부터
 │ state 1·2·3·4 ────────▶ 사용자에게 묻고 멈춘다 │
 │                                               │
 │ 이어받기:  0x29 op 0 → 다시 확인              │
 │            0x29 op 1 (offset, prefix) ──────▶ │  세션을 이어받기로 연다
 │            0x27 CHUNK (offset 부터) … 0x28    │
 │ 처음부터:  0x29 op 0 → 다시 확인              │
 │            0x29 op 2 (held size, crc) ──────▶ │  그 부분 파일만 지운다
 │            0x26 BEGIN → 0x27 (0 부터) … 0x28  │  0 부터
 │ 취소:      아무것도 보내지 않는다             │  부분 파일은 그대로
```

장치가 모든 바이트를 갖고 있고 COMMIT 만 못 받았으면 `resume_offset == total_size` 다. op 1 뒤에 청크
없이 바로 COMMIT 한다.

### 11.2 무엇을 묻는가

ACC 는 `state = 1` 이어도 **자기 파일의 앞 `resume_offset` 바이트의 CRC32** 를 장치의 `prefix_crc32` 와 비교한
뒤에만 이어받기를 권한다. BEGIN 만 받아 0바이트를 가진 상태(`state = 1`, `resume_offset = 0`)는 이어받을 것이
없으므로 묻지 않고 BEGIN 으로 보낸다. 물을 것이 있으면 `device_push_motion_file` 은 outcome `pushNeedsChoice` 와
`choice` 를 돌려주고 끝난다. 장치에서 바뀐 것은 없다.

| `choice.state` | 언제 | 선택지 |
|---|---|---|
| `resumable` | 이 파일의 앞부분이 있고 CRC32 가 맞다 | **이어받기**(기본) · 처음부터 다시 보내기 · 취소 |
| `alreadyStored` | 같은 파일이 이미 저장되어 있다 | **보내지 않기**(기본) · 다시 보내기 |
| `otherPartial` | 다른 파일의 부분 파일이 있다 | **취소**(기본) · 지우고 처음부터 보내기 |
| `otherPartialActive` | 위와 같고 지금 세션이 열려 있다 | 위와 같음. 다른 전송이 중단된다고 경고한다 |
| `mismatch` | 크기와 CRC32 는 같다는데 앞부분의 내용이 다르다 | 취소 · 처음부터 다시 보내기 |
| `nothingHeld` | 이어받으라고 했는데 그 사이 부분 파일이 없어졌다 | 취소 · 처음부터 보내기 |

대답은 같은 명령을 `start` 를 붙여 다시 부르는 것이다: `{kind:"resume"}` 또는
`{kind:"startOver", heldTotalBytes, heldCrc32}`.

**push 자신이 다시 확인한다.** `start` 가 있어도 먼저 op 0 으로 조회하고, 화면에 보여 준 것과 달라졌으면
다시 묻는다. "처음부터" 는 `heldTotalBytes`·`heldCrc32` 가 가리키는 **그 부분 파일만** 지운다. 조회와 다음 명령
사이에 상태가 바뀌면 조회부터 최대 3번 되풀이한다.

### 11.3 지원하지 않는 장치

* `0xFD` 나 `ERR_UNKNOWN_CMD` 로 거절하면 곧바로 §3·§8 의 방식으로 보낸다: BEGIN 으로 0 부터, 포기하면
  abort COMMIT.
* op 0 에 끝까지 응답이 없으면 PING 을 3번까지 보낸다. PONG 이 오면 op 0 을 한 번 더 시도하고, 그래도 조용하면
  모르는 명령을 무시하는 보드로 보고 같은 방식으로 보낸다. PONG 도 없으면 아무것도 보내지 않고 실패로 끝낸다.
* 남은 위험: `0x29` 를 아는 장치가 op 0 에는 끝까지 답하지 못하고 PING 에만 답한 경우, BEGIN 이 부분 파일을
  묻지 않고 대신한다. 저장된 파일은 영향받지 않는다.

### 11.4 장치 규칙

1. 받은 바이트는 **숨긴 임시 파일**에 쓴다. `GET_FILES` 에 나오지 않고 읽을 수도 없다. 경로·`total_size`·
   `expected_crc32`·받은 바이트의 CRC32 를 함께 둔다. CRC32 는 청크마다 이어서 계산해 조회에 바로 답한다.
2. 목적지의 기존 파일은 COMMIT 의 CRC32 가 맞을 때까지 **그대로** 둔다. 맞으면 한 번에 바꿔치기한다.
3. 부분 파일은 장치마다 **하나**다.

| 사건 | 세션 | 부분 파일 | 목적지 파일 |
|---|---|---|---|
| COMMIT, CRC32 일치 | 닫힘 | 파일이 된다 | 바뀐다 |
| COMMIT, CRC32 불일치 (옛 ACC 의 abort 포함) | 닫힘 | 지운다 | 유지 |
| `0x29` op 2, 식별값 일치 | 닫힘 | 지운다 | 유지 |
| `0x26` BEGIN (같은 경로이거나 열린 세션이 없음) | 0 부터 새로 | 빈 것으로 바뀐다 | 유지 |
| 180초 동안 청크 없음 | 닫힘 | **유지** | 유지 |
| MCU 재부팅 (`0x08`) | 닫힘 | **유지** | 유지 |

4. BEGIN 이나 op 1 이 세션을 열면 기억해 둔 마지막 COMMIT 결과(§8.7)를 지운다. 새 전송의 COMMIT 이 옛 결과로
   답해지면 안 된다.
5. 다른 파일의 세션이 열려 있을 때의 BEGIN 은 전처럼 `ERR_TX_BUSY` 다. op 2 로 그 부분 파일을 지우면 세션도
   닫힌다.

옛 ACC 는 달라진 것을 느끼지 못한다. 그 BEGIN 은 남은 부분 파일을 묻지 않고 대신하고, abort COMMIT 은
부분 파일을 지운다.

### 11.5 취소와 포기

`0x29` 에 답한 장치에는 **abort COMMIT 을 보내지 않는다.** 그래서 마지막 청크를 포함해 모든 청크에서 취소를
받아들일 수 있다.

| 끝난 이유 | 보고 |
|---|---|
| 취소·무응답, 장치가 받은 바이트가 있음 | `pushPartialKept` + `keptBytes` |
| 취소, 받은 바이트가 없음 | `pushCancelled` |
| 무응답, 받은 바이트가 없음 | `pushNotStored` |
| 장치가 청크나 COMMIT 을 거절 | 다시 조회한다. 부분 파일이 있으면 실제 위치로 `pushPartialKept`, 이미 저장됐으면 `pushStoredVerified`, 아니면 `pushDeviceError` |
| COMMIT 에 무응답 | `pushUnconfirmed` (전과 같다). 다시 보내면 조회가 답을 준다 |

`keptBytes` 는 장치가 확인해 준 바이트 수다. 마지막 응답만 유실됐다면 장치는 청크 하나를 더 갖고 있을 수 있고,
이어받을 위치는 항상 다음 조회가 정한다.

묻기만 하고 끝난 push(`pushNeedsChoice`)는 작업 이력에 남기지 않는다.

### 11.6 휴대폰 웹

업로드가 끝난 뒤에야 장치를 조회할 수 있어서, 서버가 대신 정하지 않고 휴대폰에 되묻는다.

```
PUT /api/devices/{id}/motions?name=<이름>                                        묻기 전
PUT /api/devices/{id}/motions?name=<이름>&start=resume                           이어받기
PUT /api/devices/{id}/motions?name=<이름>&start=over&heldTotalBytes=&heldCrc32=  처음부터
```

* `start` 없이 보낸 파일을 장치가 이미 갖고 있으면 `transferDone` 이벤트가 `outcome: "pushNeedsChoice"` 와
  `choice`(§11.2 와 같은 필드)를 싣는다. 장치에는 아무것도 보내지 않은 상태다.
* 페이지는 고른 파일을 그대로 들고 바이트 수와 비율을 보여 주며 묻고, 대답을 `start` 로 붙여 다시 올린다.
* 다른 값이나 빠진 값은 `400 badStart` 다. **`start` 가 없을 때 이어받는 일은 없다.**

### 11.7 측정

`motion_push_radio_tests.rs` 가 실제 엔진과 `vd-serve` 로 40,000바이트 파일을 약 10·50·95 % 에서 끊고(취소,
무응답, MCU 재부팅) 이어받는다. 모두 장치의 CRC32 가 일치했고, 처음부터 보낼 때보다 적게 보냈다. 취소로 끊은
경우 UART 로 쓴 바이트는 다음과 같다.

| 무선 | 처음부터 | 10 % 에서 이어받기 | 50 % | 95 % |
|---|---|---|---|---|
| 정상 | 96,151 | 86,323 | 47,117 | 4,272 |
| 나쁨 | 170,651 | 148,049 | 83,000 | 11,426 |
| 매우 나쁨 | 263,695 | 212,265 | 113,079 | 7,066 |

실제 XBee 와 STM32 로는 재지 못했다.

### 11.8 구현 위치

| 위치 | 내용 |
|------|------|
| `crates/acc-protocol/src/write_resume.rs` | 요청·응답 코덱. VD 도 같은 것을 쓴다 |
| `src/commands/motion_resume.rs` | 조회 결과와 사용자의 대답으로 할 일을 정하는 `plan()` |
| `src/commands/motion_files.rs` | `Push`: 조회·이어받기·폐기·전송·취소 |
| `crates/acc-lan-web/src/server/files.rs`, `mobile/app.js` | 휴대폰 업로드와 질문 |
| `src/stores/motionTransferStore.ts` | `pushPrompt`, `answerPush` |
| `src/routes/device-detail/MotionTab/PushChoiceDialog.tsx` | 질문 창 |
| `vd/crates/vd-core/src/{sd,device}.rs` | 부분 파일과 세션 |

---

## 12. 유니캐스트와 TX Status (push)

push 의 요청(`0x26`–`0x29`)은 장치의 64비트 XBee 주소를 알면 그 주소로 보내고, 조각마다 무선기의
TX Status `0x8B` 를 받은 뒤 다음 조각을 보낸다. 고정 간격(§10.1)보다 빠르고, 무선기의 버퍼를 넘치게 하지 않는다.
**프로토콜·opcode·조각 형식은 그대로이고 장치 펌웨어가 할 일은 없다.**

나머지 명령과 pull·조회(`0x24`, `0x25`)는 예전처럼 broadcast 다. 요청이 한 조각이라 얻을 것이 없고, 정지처럼
급한 명령이 옛 주소 때문에 늦어지면 안 된다. NACK 에 답하는 조각 재전송은 원래부터 유니캐스트다.

### 12.1 주소와 broadcast 로 물러서기

주소는 장치의 응답을 받을 때마다 배우고 고친다. 다음이면 broadcast 로 보낸다.

| 경우 | 동작 |
|---|---|
| 주소를 모른다 | 처음부터 broadcast. 응답이 오면 다음 명령부터 유니캐스트 |
| `0x8B` 가 전달 실패를 알린다 | 같은 `msg_id` 로, 전달됐다고 보고되지 않은 첫 조각부터 broadcast |
| 응답이 없다 | 다음 시도(§8.4)는 broadcast, 그것도 답이 없으면 다시 유니캐스트로 번갈아 보낸다. 유니캐스트도 시도 하나로 센다. 시도 사이에 포트를 놓아야 정지 명령이 늦지 않는다 |
| 유니캐스트가 연달아 3번 실패했다 | 60초 동안 broadcast 만 쓰고 다시 시도한다 |

* 전달 실패 보고로 인한 broadcast 는 시도를 더 쓰지 않는다.
* 무선기를 바꾼 장치는 broadcast 의 응답으로 새 주소를 배운다. 유니캐스트가 실패하면 그 주소를 다시 쓰기 전에
  반드시 broadcast 를 한 번 보낸다.
* 응답 전까지 DONE·NACK 은 여전히 알던 주소의 것만 센다. broadcast 까지 답이 없고 그동안 그 주소에서 아무것도
  들리지 않았으면 주소를 잊고, 그 뒤로는 새 무선기의 DONE·NACK 도 센다.
* 두 번 도착한 요청은 §8.6·§8.7 의 중복 규칙이 처리한다.

### 12.2 TX Status 로 속도 맞추기

* 조각마다 0 이 아닌 프레임 ID 를 쓰고 **그 ID 의** `0x8B` 만 센다. 앞선 조각의 늦은 성공은 무시하고, 늦은 실패는
  전달 실패로 다룬다. 기다리기 전에 도착한 보고도 센다.
* 한 조각을 최대 200 ms 기다린다. 오지 않으면 고정 간격으로 이어 간다. 3번 놓치면 그 뒤로는 기다리지 않고
  예전 간격을 쓰며, 보고가 다시 보이면 다음 메시지에서 다시 기다려 본다.
* 보고가 아무리 빨라도 조각 시작 간격은 10 ms 이상이다.
* 시간은 모두 주입된 `Clock` 으로 잰다.

### 12.3 VD 의 모형

VD 는 `0x8B` 를 무선 점유 시간만큼 늦춘다. 가득 찬 조각이면 유니캐스트 21 ms, broadcast 32 ms(4번 송신)다.
유니캐스트는 그 주소의 보드에만 가고, 없는 주소면 `0x25`, 응답받지 못하면 `0x21` 이다. 자세한 것은
`vd/README.md` 에 있다.

### 12.4 VD 로 잰 값

64 KB, 정상 무선, 가상 시간이다. 이전 값도 같은 시험 장치로 다시 쟀다.

| 단계 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| 이전 (broadcast, 고정 간격) | 78.0 s | 79.1 s | 91.9 s | 118.7 s | 155.4 s |
| 유니캐스트와 `0x8B` | 61.5 s | 62.5 s | 64.7 s | 69.3 s | 74.9 s |
| 유니캐스트, `0x8B` 가 없는 무선기 | 78.7 s | 79.8 s | 92.6 s | 119.3 s | 155.8 s |

나쁜 무선(§10.3)에서 32 KB 를 시드 8개로 보냈다.

| 무선기의 재전송 | 1단계 | 2단계 |
|---|---|---|
| 없음 (`mac:0`) | 3/8 | 8/8 · 151 s |
| 최대 10번 (`mac:10`) | 8/8 · 61 s | 8/8 · 66 s |

**실제 XBee 로 확인할 것**: 유니캐스트와 broadcast 의 실제 `0x8B` 지연, USB 어댑터의 지연 타이머(FTDI 기본
16 ms 면 이득이 거의 사라질 수 있어 1 ms 로 낮춘다), `RR`·`MT`·`NP` 설정, 첫 유니캐스트의 경로 탐색 시간, 여러 홉.

### 12.5 구현 위치

| 위치 | 내용 |
|------|------|
| `crates/acc-xbee/src/transport.rs` | 프레임 ID 와 `0x8B` 짝짓기 |
| `crates/acc-xbee/src/service.rs` | 주소 기억, 조각 속도, 전달 실패 뒤의 broadcast |
| `crates/acc-xbee/src/serial.rs` | 유니캐스트 선택, 답이 없을 때의 broadcast |
| `crates/acc-xbee/tests/unicast.rs` | 규칙별 시험 |
| `src/commands/motion_push_radio_tests.rs` | VD 와의 종단 시험, 위의 측정 |
