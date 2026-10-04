# Motion File Transfer — chunked binary path (`0x24`–`0x28`)

Stage 1 of 3: **protocol only**. 이 문서는 ACC `acc-protocol` 과 VD(`../vd`) 가 함께 구현하는
청크 전송 계약이다. UI(Motion 탭, 파일 피커, i18n)는 stage 2 의 몫이며 여기에는 없다.

> **이 다섯 opcode 는 현재 `stm32_xbee_com` 에 없다.** `.ref/stm32_xbee_com` 의 `Inc/binary_com.h`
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
* 파일 크기 상한은 `MAX_MOTION_FILE_BYTES = 10 * 1024 * 1024 = 10_485_760` 바이트다. 이를 넘는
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
| `total_size > 10_485_760` | `ERR_INVALID_PARAM (0x03)` |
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

VD(`../vd`)가 `0x24`–`0x28` 을 가상 SD 카드 위에서 처리한다. `crates/vd-core/src/sd.rs` 의
`SdCard` 가 바이트 저장소가 되고(내부 NUL 과 2048 초과를 담기 위해), `crates/vd-core/src/device.rs`
가 핸들러와 장치당 쓰기 세션 하나를 들고 있다. 각 장치는 `Motion/` 아래에 최소 두 개의 파일을
가지고 시작한다. `docs/motion-file-transfer.md` (VD) 에 같은 내용이 적혀 있다.

`handle_get_file` / `handle_save_file` / `handle_verify_file` 의 동작은 그대로다.
`Media/` 와 `motionDataCount` 규칙(`media/mt_*.csv`)도 그대로다.
