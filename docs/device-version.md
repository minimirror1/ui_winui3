# 장치 버전 조회 — `CMD_GET_VERSION` (`0x07`)

장치 상세 화면 헤더에 **펌웨어 버전**과 **XBee 프로토콜 버전**을 띄우기 위한 질의 하나의 계약이다.
ACC(`acc-protocol`), VD(`../vd`), 그리고 나중에 STM32 가 함께 구현한다.

> **이 opcode 는 현재 `stm32_xbee_com` 에 없다.** `.ref/stm32_xbee_com` 의 `Inc/binary_com.h` 는
> `0x06` 다음을 바로 `0x10` 으로 넘기고 `0x07`–`0x0F` 를 비워 두고 있다. `0x24`–`0x28`
> (`motion-file-transfer.md`) 과 같은 처지로, **STM32 가 나중에 구현해야 할 계약**이다. 지금 이
> 계약을 실제로 말하는 것은 VD 뿐이고, 실제 보드는 §5 를 구현할 때까지 `ERR_UNKNOWN_CMD` 로
> 거절한다 (§4).

---

## 1. 왜 새 opcode 인가

장치의 버전을 실어 오는 명령도 필드도 **지금 하나도 없다.**

| 후보 | 왜 안 되는가 |
|------|-------------|
| PONG payload (`0x02`) | `state`, `init_state`, `current_ms`, `total_ms`, `power_status`, `error_status` 뿐이다. 버전 자리가 없고, PING 은 상태 폴링이 매 틱 두드리는 경로라 바이트를 늘릴 자리도 아니다. |
| `FRAG_VERSION 0x01` (`Inc/fragment_protocol.h`) | fragment 헤더 1바이트 버전이다. 4자리 버전이 아니고, 라이브러리 버전과도 다른 값이다. |
| `acc-backend` 의 `BackendFirmwareVersion` | REST 서버 오브젝트 등록 때 **사람이 입력하는 값**이다. 와이어와 아무 관계가 없고, 장치가 실제로 무엇을 돌리는지 말해 주지 않는다. |

`0x07` 을 고른 이유는 **시스템/제어 그룹(`0x01` PING … `0x06` ERROR_CLEAR)의 다음 빈 값**이기
때문이다. `0x07`–`0x0F` 가 통째로 비어 있으므로 기존 그룹 경계를 건드리지 않는다.

---

## 2. "XBee 프로토콜 버전" 이 무엇인가

**우리 XBee 통신 라이브러리(`stm32_xbee_com`) 자신의 버전이다** — 바이너리 프로토콜
(`binary_com.c`) + fragment 계층(`fragment_tx.c` / `fragment_rx.c`) 을 합친 그 소프트웨어.
`docs/VERSION_HISTORY.md` 와 커밋 제목이 쓰는 그 형식, 즉 `SW v1.1.17.0` 의 네 자리를 그대로
싣는다.

**XBee 무선 모듈 자체의 펌웨어 버전(`AT VR`)이 아니다.** 모듈 펌웨어는 Digi 가 매기는 값이고,
`acc-xbee` 는 `SH`/`SL`(주소)만 읽는다. 둘을 섞으면 "프로토콜을 올렸는데 숫자가 그대로" 또는
반대 상황이 생긴다.

| 값 | 무엇 | 어디서 오는가 |
|----|------|--------------|
| `firmware` | 보드 애플리케이션 펌웨어 | App 레이어 (`App_GetFirmwareVersion`, §5) |
| `protocol` | `stm32_xbee_com` 통신 라이브러리 | 라이브러리 상수 (`BINARY_COM_VERSION_*`, §5) |

---

## 3. 와이어 형식

### 3.1 요청

기존 §2.1 요청 헤더 그대로, **payload 없음**.

```
src(1) tar(1) cmd(1)=0x07 payload_len(2, LE)=0
```

* `tar_id` 는 **장치 id 하나**다. 브로드캐스트(`0xFF`)는 이 질의에서 쓰지 않는다 — 한 번에 한
  장치만 묻는다.
* payload 가 비어 있지 않으면 장치는 `ERR_INVALID_INPUT` 으로 거절한다. `CMD_ERROR_CLEAR`
  (`0x06`) / `CMD_GET_OPERATE_TIME` (`0x31`) 의 `payload_len != 0` 검사와 같은 규칙이다.

### 3.2 OK 응답

기존 §2.2 응답 헤더 + **8바이트 payload**, 전부 `u8`:

| offset | 필드 |
|--------|------|
| 0 | `fw_major` |
| 1 | `fw_minor` |
| 2 | `fw_patch` |
| 3 | `fw_build` |
| 4 | `proto_major` |
| 5 | `proto_minor` |
| 6 | `proto_patch` |
| 7 | `proto_build` |

필드 하나가 1바이트이므로 **payload 안에는 엔디언이 없다.** 헤더의 `payload_len` 은 늘 그랬듯
u16 LE 다.

디코더 규칙 (`acc_protocol::deserializer::parse_get_version_response`):

* **8바이트보다 짧으면 오류**다. 받아들이면 두 버전 중 하나를 0 으로 꾸며 주게 되고, 그러면
  "버전을 모른다" 와 "버전이 `0.0.0.0` 이다" 를 구분할 수 없다.
* **8바이트를 넘는 뒷부분은 무시**한다. 그 자리는 예약이고, 모르는 필드 때문에 아는 두 버전을
  버릴 이유가 없다.

### 3.3 표시

`format!("{}.{}.{}.{}", major, minor, patch, build)` — 10진수 네 자리, 0 채우기 없음, `v` 접두사
없음. `1.0.0.0`, `1.1.17.0`, `255.255.255.255`.

### 3.4 hex 예시

장치 1, 펌웨어 `1.0.0.0`, 프로토콜 `1.1.17.0`:

```
요청 : 00 01 07 00 00
응답 : 01 00 07 00 08 00 | 01 00 00 00 | 01 01 11 00
       └ src=1 tar=0 cmd=0x07 status=OK len=8  └ fw 1.0.0.0  └ proto 1.1.17.0 (0x11 = 17)
```

---

## 4. `0x07` 을 모르는 펌웨어

현재 보드는 정의되지 않은 명령을 `SendErrorResponse` 로 거절한다: 명령 바이트는 **`0xFF`
(`CMD_ERROR`)**, status 는 `ERROR`, payload 는 `error_code(ERR_UNKNOWN_CMD=0x02) + msg_len + msg`.

```
응답 : 01 00 FF 01 02 00 | 02 00
                          └ ERR_UNKNOWN_CMD, 메시지 없음
```

그 프레임은 **어떤 요청도 등록하지 않은 상관 키**를 들고 오므로, 그냥 두면 버려진다. 그래서
`acc-xbee` 의 상관기(`crates/acc-xbee/src/correlation.rs`)는 `0xFF` 프레임을 같은 장치의
**`0x24`–`0x28` 또는 `0x07`** 대기자에게 접어 넣는다 (`folds_cmd_error`). 접지 않으면 구형 보드가
**무응답과 구분되지 않아** 응답 타임아웃을 한 번 다 쓰고 나서야 `—` 가 된다.

바뀌지 않는 것:

* `0x07` 은 **일반 응답 타임아웃**을 그대로 쓴다. `0x24`–`0x28` 의 2구간 DONE 포기(1000 ms,
  `docs/link-recovery.md` §3)에 **넣지 않는다** — 침묵에 재전송하지 않는 질의이므로 그 시계가
  필요 없다.
* **재시도도 없다.** 거절은 그 자체로 답이다. 거절 한 번에 ACC 는 `—` 를 표시하고, 장치가 보낸
  문장을 툴팁으로 보여준다.

ACC 쪽 동작:

| 결과 | `firmwareVersion` / `protocolVersion` | `error` |
|------|---------------------------------------|---------|
| OK, 8바이트 이상 | 두 문자열 | `null` |
| 무응답 | `null` | `"No response from device."` |
| `CMD_ERROR` (`ERR_UNKNOWN_CMD` 등) | `null` | 장치의 문장 (`error_text::describe`) |
| 8바이트 미만 payload | `null` | `"Invalid version payload."` |

**버전을 꾸며 내지 않는다.** `0.0.0.0` 을 넣으면 "구형 보드" 가 "버전 0 인 보드" 로 보인다.

ACC 의 인프로세스 가상 장치(`acc-core`)도 `0x07` 을 모른다 — 일부러 그대로 둔다. 가상 모드에서
헤더는 `—` 를 보여주고, 그게 구형 보드에서 보게 될 화면과 같다. 버전을 실제로 말하는 가상
장치가 필요하면 VD 를 쓴다.

---

## 5. STM32 펌웨어가 추가해야 할 것

구현 순서대로, 전부 `stm32_xbee_com` 안에서:

1. **`Inc/binary_com.h` 의 `BinCmd` 에 값 추가**

   ```c
   CMD_ERROR_CLEAR     = 0x06,
   CMD_GET_VERSION     = 0x07,   /* 추가 */
   CMD_GET_MOTORS      = 0x10,
   ```

2. **라이브러리 자신의 버전을 상수로 공개** — `Inc/binary_com.h`. 값은 그 릴리스의 `SW` 버전과
   **같아야 한다** (`docs/VERSION_HISTORY.md` 의 제목).

   ```c
   /* stm32_xbee_com 자신의 버전. VERSION_HISTORY.md 의 "SW vX.Y.Z.B" 와 같은 값. */
   #define BINARY_COM_VERSION_MAJOR  1u
   #define BINARY_COM_VERSION_MINOR  1u
   #define BINARY_COM_VERSION_PATCH  17u
   #define BINARY_COM_VERSION_BUILD  0u
   ```

3. **App 레이어에서 펌웨어 버전을 받는 weak 스텁** — `Inc/device_hal.h`, 다른 `App_*` 와 같은
   방식(선언 + `__weak` 기본 구현). 기본값은 `0.0.0.0` 보다 `1.0.0.0` 이 낫다 — 재정의하지 않은
   보드가 "버전 0" 으로 보이지 않는다.

   ```c
   /**
    * @brief 애플리케이션 펌웨어 버전 네 자리를 채운다.
    * @param out[4]  major, minor, patch, build 순서.
    * @note CMD_GET_VERSION 이 호출한다. weak 기본값은 1,0,0,0.
    */
   void App_GetFirmwareVersion(uint8_t out[4]);
   ```

4. **`Src/binary_com.c` 에 `HandleGetVersion` + dispatch 분기**

   ```c
   static void HandleGetVersion(BinaryContext *ctx, uint8_t src_id,
                                const uint8_t *payload, uint16_t payload_len)
   {
       (void)payload;

       if (payload_len != 0u) {                        /* HandleErrorClear 와 같은 검사 */
           SendErrorResponse(ctx, src_id, (uint8_t)CMD_GET_VERSION,
                             ERR_INVALID_INPUT, NULL);
           return;
       }

       uint8_t resp[8];
       App_GetFirmwareVersion(&resp[0]);
       resp[4] = (uint8_t)BINARY_COM_VERSION_MAJOR;
       resp[5] = (uint8_t)BINARY_COM_VERSION_MINOR;
       resp[6] = (uint8_t)BINARY_COM_VERSION_PATCH;
       resp[7] = (uint8_t)BINARY_COM_VERSION_BUILD;

       SendBinaryResponse(ctx, src_id, (uint8_t)CMD_GET_VERSION, BIN_STATUS_OK, resp, 8u);
   }
   ```

   `HandleBinaryPacket` 의 `switch` 에 `case CMD_GET_VERSION:` 한 줄을 `CMD_ERROR_CLEAR` 다음에
   넣는다.

5. **`docs/VERSION_HISTORY.md` 에 항목 추가** — 새 명령이므로 **프로토콜 변경**이다. opcode,
   payload 8바이트 배치, `payload_len != 0` → `ERR_INVALID_INPUT`, 그리고 `App_GetFirmwareVersion`
   을 재정의해야 하는 보드가 어디인지(mock/real 양쪽) 적는다.

> 4번의 `SendErrorResponse` 는 전달받은 `cmd` 를 **읽지 않고** `CMD_ERROR` 를 보낸다
> (`motion-file-transfer.md` 와 VD 의 `DeviceSim::error` 가 길게 설명하는 그 동작). 그래서 §4 의
> 접기 규칙이 필요하다. 그 동작을 고칠 생각이면 `0x07` 과 무관하게 따로 고쳐야 한다.

---

## 6. 구현 위치

| 역할 | 파일 |
|------|------|
| opcode | `crates/acc-protocol/src/proto.rs` (`BinaryCommand::GetVersion`) |
| 값 타입 / payload 인코딩 | `crates/acc-protocol/src/device_version.rs` |
| 요청 인코딩 | `crates/acc-protocol/src/serializer.rs` (`encode_get_version`) |
| 응답 디코딩 | `crates/acc-protocol/src/deserializer.rs` (`parse_get_version_response`) |
| 시리얼 모니터 표시 | `crates/acc-protocol/src/packet_decoder.rs` |
| `CMD_ERROR` 접기 | `crates/acc-xbee/src/correlation.rs` (`folds_cmd_error`) |
| Tauri 커맨드 | `src/commands/device.rs` (`device_get_version`, `DeviceVersionDto`) |
| 프런트엔드 질의 | `app/src/routes/device-detail/useDeviceVersion.ts` |
| 화면 | `app/src/routes/device-detail/DeviceHeader.tsx` |
| 가상 장치 | `../vd/crates/vd-core/src/device.rs` (`handle_get_version`) |
