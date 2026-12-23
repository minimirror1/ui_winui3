# 장치 버전 조회 — `CMD_GET_VERSION` (`0x07`)

장치 상세 화면에 **펌웨어 버전**, **통신 라이브러리 버전**, **장치 종류**를 띄우기 위한 질의 하나의
계약이다. ACC(`acc-protocol`), VD(`../vd`), 그리고 나중에 STM32 가 함께 구현한다.

> **이 opcode 는 현재 `stm32_xbee_com` 에 없다.** `0x24`–`0x28` (`motion-file-transfer.md`) 과 같은
> 처지로, **STM32 가 나중에 구현해야 할 계약**이다. 지금 이 계약을 실제로 말하는 것은 VD 뿐이다.
>
> **이전 8바이트 형식과는 호환하지 않는다.** 그 형식을 말하는 통신 라이브러리는 배포된 적이 없으므로
> 9바이트가 이 명령의 첫 기준이다.

---

## 1. 왜 새 opcode 인가

장치의 버전을 실어 오는 명령도 필드도 이 명령 말고는 **하나도 없다.**

| 후보 | 왜 안 되는가 |
|------|-------------|
| PONG payload (`0x02`) | `state`, `init_state`, `current_ms`, `total_ms`, `power_status`, `error_status` 뿐이다. 버전 자리가 없고, PING 은 상태 폴링이 매 틱 두드리는 경로라 바이트를 늘릴 자리도 아니다. |
| `FRAG_VERSION 0x01` (`Inc/fragment_protocol.h`) | fragment 헤더 1바이트 버전이다. 4자리 버전이 아니고, 라이브러리 버전과도 다른 값이다. |
| `acc-backend` 의 `BackendFirmwareVersion` | REST 서버 오브젝트 등록 때 싣는 값이다. 와이어와 아무 관계가 없고, 장치가 실제로 무엇을 돌리는지 말해 주지 않는다. |

`0x07` 을 고른 이유는 **시스템/제어 그룹(`0x01` PING … `0x06` ERROR_CLEAR)의 다음 빈 값**이기
때문이다.

---

## 2. 세 값이 무엇인가

| 값 | 화면 이름 (ko / en / zh) | 무엇 | 어디서 오는가 |
|----|--------------------------|------|--------------|
| `firmware` | 펌웨어 버전 / Firmware version / 固件版本 | 장치 애플리케이션 펌웨어 | App 레이어 (STM32 `App_GetFirmwareVersion`, VD `--firmware-version`, VD 기본값 `1.0.0.0`) |
| `comm_lib` | 통신 라이브러리 버전 / Communication library version / 通信库版本 | 장치가 실제로 돌리는 통신 라이브러리 = 바이너리 프로토콜 + fragment 계층 | 라이브러리 자신의 버전 상수 |
| `device_kind` | 장치 종류 / Device kind / 设备类型 | 실제 보드인가 VD 인가 | 빌드 상수 |

**통신 라이브러리 버전**은 Rust 쪽에서 `acc-protocol` 과 `acc-link` 두 크레이트가 **공유하는 번호 하나**다.

* 값은 `acc-protocol/Cargo.toml` 의 `version` (`CARGO_PKG_VERSION`) 이고, 넷째 자리는 항상 0 이다:
  `1.0.0` → `1.0.0.0`. 코드에서는 `acc_protocol::device_version::COMM_LIB_VERSION`.
* **와이어로 나가는 것이 바뀌면 두 크레이트의 `version` 을 함께 올린다.** 둘이 다르면
  `crates/acc-xbee/tests/comm_lib_version.rs` 가 실패한다. VD 의 두 `Cargo.lock` 도 같이 갱신된다.
* VD 는 그 크레이트를 그대로 링크하므로 자기가 실제로 돌리는 버전을 보고한다. 손으로 적은 번호가 없다.
* STM32 로 옮긴 라이브러리는 옮겨 온 버전과 같은 번호를 보고한다.

**XBee 무선 모듈 자체의 펌웨어 버전(`AT VR`)이 아니다.** 모듈 펌웨어는 Digi 가 매기는 값이다.

---

## 3. 와이어 형식

### 3.1 요청

기존 §2.1 요청 헤더 그대로, **payload 없음**.

```
src(1) tar(1) cmd(1)=0x07 payload_len(2, LE)=0
```

* `tar_id` 는 **장치 id 하나**다. 브로드캐스트(`0xFF`)는 이 질의에서 쓰지 않는다 — 한 번에 한
  장치만 묻는다.
* payload 가 비어 있지 않으면 장치는 `CMD_ERROR` / `ERR_INVALID_INPUT` 으로 거절한다.
  `CMD_ERROR_CLEAR` (`0x06`) / `CMD_GET_OPERATE_TIME` (`0x31`) 의 `payload_len != 0` 검사와 같은
  규칙이다.

### 3.2 OK 응답

기존 §2.2 응답 헤더 + **정확히 9바이트 payload**, 전부 `u8`:

| payload offset | 프레임 offset | 필드 |
|--------|--------|------|
| 0 | 6 | `fw_major` |
| 1 | 7 | `fw_minor` |
| 2 | 8 | `fw_patch` |
| 3 | 9 | `fw_build` |
| 4 | 10 | `lib_major` |
| 5 | 11 | `lib_minor` |
| 6 | 12 | `lib_patch` |
| 7 | 13 | `lib_build` |
| 8 | 14 | `device_kind` |

필드 하나가 1바이트이므로 **payload 안에는 엔디언이 없다.** 헤더의 `payload_len` 은 늘 그랬듯
u16 LE 다.

`device_kind`:

| 값 | 뜻 |
|----|----|
| `0x01` | STM32 실제 장치 |
| `0x02` | VD 가상 장치 |
| 그 밖 | 모르는 종류. **오류가 아니다** — `DeviceKind::Unknown(u8)` 로 받아 "알 수 없음 (0x7F)" 처럼 값을 보여 준다. |

디코더 규칙 (`acc_protocol::deserializer::parse_get_version_response`):

* **길이가 9가 아니면 오류**다. 짧아도, 길어도 거절한다. 호환해야 할 다른 길이가 없으므로, 길이가 다르다는
  것은 곧 다른 형식이라는 뜻이고 앞부분만 읽으면 엉뚱한 바이트를 버전으로 보여 주게 된다.
* 필드를 더 실어야 하면 통신 라이브러리 버전을 올리고 이 표와 `DEVICE_VERSION_PAYLOAD_SIZE` 를 함께
  바꾼다.

### 3.3 표시

`format!("{}.{}.{}.{}", major, minor, patch, build)` — 10진수 네 자리, 0 채우기 없음, `v` 접두사
없음. `1.0.0.0`, `255.255.255.255`.

### 3.4 hex 예시

장치 1(VD), 펌웨어 `1.0.0.0`, 통신 라이브러리 `1.0.0.0`:

```
요청 : 00 01 07 00 00
응답 : 01 00 07 00 09 00 | 01 00 00 00 | 01 00 00 00 | 02
       └ src=1 tar=0 cmd=0x07 status=OK len=9
                           └ fw 1.0.0.0  └ lib 1.0.0.0  └ VD
```

---

## 4. 버전을 받지 못하는 경우

`0x07` 이 없는 통신 라이브러리는 다른 모르는 명령과 똑같이 `CMD_UNSUPPORTED` (`0xFD`) 로 거절한다
(`protocols/binary-protocol-spec.md` §4.11):

```
응답 : 01 00 FD 01 01 00 | 07
```

지금 현장의 보드는 `CMD_UNSUPPORTED` 도 모르므로 `0xFF` (`CMD_ERROR`) + `ERR_UNKNOWN_CMD` 로 답한다.
그 프레임에는 거절한 opcode 가 없어서, `acc-xbee` 의 상관기는 같은 장치의 **`0x07` 또는
`0x24`–`0x28`** 대기자에게만 그것을 접어 넣는다 (`folds_cmd_error`).

바뀌지 않는 것:

* `0x07` 은 **일반 응답 타임아웃**을 그대로 쓴다.
* **재시도도 없다.** 거절은 그 자체로 답이다.

ACC 쪽 동작 (`DeviceVersionDto`):

| 결과 | `firmwareVersion` / `commLibVersion` / `deviceKind` | `error` |
|------|---------------------------------------|---------|
| OK, 9바이트 | 두 문자열과 종류 바이트 | `null` |
| 무응답 | `null` | `"No response from device."` |
| `CMD_UNSUPPORTED` | `null` | `"Unsupported CMD 0x07 (GetVersion)."` |
| `CMD_ERROR` | `null` | 장치의 문장 (`error_text::describe`) |
| 길이가 9가 아닌 payload | `null` | `"Invalid version payload: expected 9 bytes, got 8."` |

화면은 `—` 를 표시하고 `error` 를 툴팁으로 보여 준다. `CMD_UNSUPPORTED` 와 길이 오류는 화면 언어로
바꿔 보여 준다("지원하지 않는 CMD입니다 (0x07). …", "버전 응답의 길이가 맞지 않습니다. …" —
`app/src/ipc/backendErrors.ts`).

**버전을 꾸며 내지 않는다.** `0.0.0.0` 을 넣으면 "버전을 모르는 보드" 가 "버전 0 인 보드" 로 보인다.

ACC 의 인프로세스 가상 장치(`acc-core`)도 `0x07` 을 모른다 — 일부러 그대로 둔다. 가상 모드에서는
`—` 를 보여준다. 버전을 실제로 말하는 가상 장치가 필요하면 VD 를 쓴다.

---

## 5. STM32 펌웨어가 추가해야 할 것

구현 순서대로, 전부 `stm32_xbee_com` 안에서:

1. **`Inc/binary_com.h` 의 `BinCmd` 에 값 추가**

   ```c
   CMD_ERROR_CLEAR     = 0x06,
   CMD_GET_VERSION     = 0x07,   /* 추가 */
   CMD_GET_MOTORS      = 0x10,
   ...
   CMD_UNSUPPORTED     = 0xFD,   /* 추가, 응답 전용 — binary-protocol-spec.md §4.11 */
   CMD_ERROR           = 0xFF,
   ```

2. **라이브러리 자신의 버전과 장치 종류를 상수로 공개** — `Inc/binary_com.h`. 버전은 옮겨 온
   `acc-protocol` / `acc-link` 버전과 **같아야 한다**.

   ```c
   #define BINARY_COM_VERSION_MAJOR  1u
   #define BINARY_COM_VERSION_MINOR  0u
   #define BINARY_COM_VERSION_PATCH  0u
   #define BINARY_COM_VERSION_BUILD  0u

   #define BINARY_COM_DEVICE_KIND    0x01u   /* STM32 실제 장치 */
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

       uint8_t resp[9];
       App_GetFirmwareVersion(&resp[0]);
       resp[4] = (uint8_t)BINARY_COM_VERSION_MAJOR;
       resp[5] = (uint8_t)BINARY_COM_VERSION_MINOR;
       resp[6] = (uint8_t)BINARY_COM_VERSION_PATCH;
       resp[7] = (uint8_t)BINARY_COM_VERSION_BUILD;
       resp[8] = (uint8_t)BINARY_COM_DEVICE_KIND;

       SendBinaryResponse(ctx, src_id, (uint8_t)CMD_GET_VERSION, BIN_STATUS_OK, resp, 9u);
   }
   ```

   `HandleBinaryPacket` 의 `switch` 에 `case CMD_GET_VERSION:` 한 줄을 `CMD_ERROR_CLEAR` 다음에
   넣고, `default:` 는 §4.11 의 `CMD_UNSUPPORTED` 로 바꾼다.

5. **`docs/VERSION_HISTORY.md` 에 항목 추가** — 새 명령이므로 **프로토콜 변경**이다. 두 opcode,
   payload 9바이트 배치, `payload_len != 0` → `ERR_INVALID_INPUT`, 그리고 `App_GetFirmwareVersion`
   을 재정의해야 하는 보드가 어디인지(mock/real 양쪽) 적는다.

---

## 6. 구현 위치

| 역할 | 파일 |
|------|------|
| opcode | `crates/acc-protocol/src/proto.rs` (`BinaryCommand::GetVersion`, `BinaryCommand::Unsupported`) |
| 값 타입 / payload 인코딩 / 라이브러리 버전 | `crates/acc-protocol/src/device_version.rs` |
| 요청 인코딩 | `crates/acc-protocol/src/serializer.rs` (`encode_get_version`) |
| 응답 디코딩 | `crates/acc-protocol/src/deserializer.rs` (`parse_get_version_response`) |
| 두 크레이트 버전 일치 검사 | `crates/acc-xbee/tests/comm_lib_version.rs` |
| 시리얼 모니터 표시 | `crates/acc-protocol/src/packet_decoder.rs` |
| 거절을 요청에 잇기 | `crates/acc-xbee/src/correlation.rs` (`take_match`, `folds_cmd_error`) |
| Tauri 커맨드 | `src/commands/device.rs` (`device_get_version`, `DeviceVersionDto`) |
| PC 화면 | `app/src/routes/device-detail/useDeviceVersion.ts`, `DeviceInfoCard.tsx` |
| 휴대폰(LAN 웹) 화면 | `crates/acc-lan-web/mobile/app.js` (`inspectView`) |
| 가상 장치 | `../vd/crates/vd-core/src/device.rs` (`handle_get_version`) |
