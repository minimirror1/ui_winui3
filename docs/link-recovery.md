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
* **최악 지연이 유계다.** 5회 × 2000 ms 응답 창 + 대기 7500 ms = **명령당 최대 17.5 초**.
  `SESSION_TIMEOUT_MS`(30 s)는 **시도 하나**에 걸리는 값이므로 충돌하지 않는다.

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

---

## 4. 경계값

| 항목 | 값 |
|---|---|
| 명령당 시도 횟수 | **5** (최초 1 + 재시도 4) |
| 재시도 1·2·3·4 직전 대기 | **500 / 1000 / 2000 / 4000 ms** |
| 시도별 타이머 | **기존 값 그대로** |

다음 상수는 **하나도 바뀌지 않는다**: `SESSION_TIMEOUT_MS`, 2000 ms 응답 창,
`FRAGMENT_TIMEOUT_MS`, `MAX_NACK_ROUNDS`, `NACK_INTERVAL_MS`, `MAX_PAYLOAD_SIZE = 30`.

재전송은 이 파일이 소유한 모션 opcode — `0x24`, `0x25`, `0x26`, `0x27`, `0x28` — 에만 걸린다.
`MOTION_CTRL` 과 `SAVE_FILE` 은 재전송되지 않는다: 그래서 재시도 루프가 범용
`SerialService` 안이 아니라 `motion_files.rs` 안에 있다. `device_list_motion_files` 가 쓰는
`GET_FILES (0x20)` 도 재전송 대상이 아니다.

---

## 5. 포기(give-up) 처리

| 포기 시점 | 보고 | 추가 전송 |
|---|---|---|
| `0x26` BEGIN / `0x27` CHUNK | 푸시 실패, **저장되지 않음** | 같은 경로로 abort `CMD_WRITE_FILE_COMMIT` **1건**, 최대 2회 시도, **답은 무시** |
| `0x28` COMMIT | 실패, 상세에 **"장치가 커밋을 확인하지 않았다"** | **없음** |
| `0x24` / `0x25` | 풀 실패 | 없음 |
| **사용자 취소 (push, 청크 루프)** | 취소, **저장되지 않음** | BEGIN/CHUNK 포기와 **같은** abort COMMIT 1건 |
| **사용자 취소 (push, BEGIN 전)** | 취소, 저장되지 않음 | 없음 — 전선에 나간 것이 없다 |
| **사용자 취소 (pull)** | 취소, 받은 것 없음 | 없음 (§5.1) |

* BEGIN/CHUNK 포기 시 장치는 세션을 열어 둔 채일 수 있다. abort COMMIT 은 **정상 COMMIT
  경로로 들어가** CRC 불일치 분기를 타고 부분 파일을 지우고 세션을 해제한다 — 장치에 별도
  abort 처리는 필요 없다.
* COMMIT 포기 시에는 **아무것도 더 보내지 않는다.** 장치가 이미 파일을 저장했을 수 있고,
  그 상태는 ACC 가 알 수 없다. 그래서 결과 문구는 "저장됨"도 "저장되지 않음"도 주장하지
  않고 **확인되지 않았다**고만 말한다.
* 어떤 경로에서도 결과 문구가 **저장되었다고 주장하지 않는다.**

### 5.1 사용자 취소도 같은 길로 나간다

취소는 **새 프로토콜이 아니다.** push 취소는 포기와 **똑같은 abort COMMIT** 을 쓰므로 장치에
추가 처리가 필요 없고(§6), pull 취소는 호스트가 조립 중이던 바이트를 버리는 것으로 끝난다 —
`0x24`/`0x25` 뒤에는 되돌릴 세션이 없으므로 **장치 쪽 읽기 abort 를 새로 만들지 않는다.**

다만 **취소를 받아들이는 지점**은 포기와 다르게 못 박혀 있다. abort COMMIT 은 평범한 COMMIT
이라서, 장치 버퍼가 `total_size` 에 못 미칠 때만 CRC 가 어긋나 부분 파일이 지워진다. 모든
바이트가 이미 들어간 뒤라면 **같은 abort COMMIT 이 파일을 저장한다.** 그래서 ACC 는 취소를
**청크를 내보내기 직전에만** 본다 (`acked < total_size` 가 보장되는 유일한 지점). **마지막 청크와
COMMIT 사이에는 취소 검사가 없다.** 자세한 표는 `motion-file-transfer.md` §9.5.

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
| ACC | `app/src-tauri/src/commands/motion_files.rs` | 재시도 루프, 대기 시간, abort COMMIT, 저장을 주장하지 않는 결과 문구, 순수 헬퍼의 단위 테스트, 취소 플래그와 취소 지점, 진행 이벤트 |
| ACC | `app/src-tauri/src/state.rs` | `AppState::motion_transfer` — 취소 플래그. `live_serial` 과 **별도**여야 취소가 전송 중에 도달한다 |
| ACC | `app/src/routes/device-detail/MotionTab/` | 전송 패널과 비율·속도·ETA 순수 계산 |
| ACC | `docs/motion-file-transfer.md` | 미래 STM32 계약 절, 진행·취소 계약(§9) |
| ACC | `docs/link-recovery.md` | 이 문서 |
| VD | `crates/vd-core/src/device.rs` | 중복 CHUNK 재-ack, COMMIT 마지막 결과 기억, `last_activity_ms`, `DeviceSim::advance` 의 180 s 폐기 |
| VD | `crates/vd-core/tests/motion_file_transfer.rs` | 장치 규칙 테스트, abort·180 s 가 임시 버퍼를 비우는지 |
| VD | `crates/vd-link/tests/fault_injection.rs` | `drop_outbound` 를 건 end-to-end 테스트 |
| VD | `crates/vd-ui/tests/json_contract.rs` | VD 명령 목록 고정 — 전송 개시 컨트롤이 생기지 못하게 |
| VD | `docs/motion-file-transfer.md` | 짧은 형태의 계약 + 이 문서로의 포인터 |

재시도 루프는 **범용 `SerialService` 안이 아니라** 모션 명령 경로에 있다 — `MOTION_CTRL` 과
`SAVE_FILE` 이 재전송되지 않아야 하기 때문이다. `acc-link` / `acc-xbee` 소스는 건드리지
않는다.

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
