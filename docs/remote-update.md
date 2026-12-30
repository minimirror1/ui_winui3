# 원격 업데이트 운영 런북 (ACC self-update)

관련 문서: [release-process.md](./release-process.md) (버전/빌드 체크리스트) ·
[`crates/acc-update/README.md`](../app/src-tauri/crates/acc-update/README.md) (클라이언트 로직) ·
[`release-relay/README.md`](../release-relay/README.md) (acc-releases 쪽 워크플로)

이 문서는 **태그 하나로 서명된 설치 파일과 업데이트 매니페스트가 게시되는 경로**, 그리고
promote / 일시정지 / 롤백 / kill switch / 키 보관을 다룬다.

---

## 1. 한눈에 보기

```text
acc-desktop (private)                                  acc-releases (public)
─────────────────────                                  ──────────────────────────────────────────
git tag v1.1.20-rc.1 ─► release.yml
   build (windows, job 1개)  NSIS 빌드 + updater 서명(.sig)
                       latest.json 생성·서명 ──push──► branch publish/v1.1.20-rc.1
                       (deploy key, ssh)                   │ publish.yml (acc-releases GITHUB_TOKEN)
                                                           ├─► release  v1.1.20-rc.1   설치 파일 + .sig
                                                           ├─► release  canary         latest.json(.minisig) 교체
                                                           └─► branch 삭제
Actions ▸ Promote ─► promote.yml  canary 매니페스트 재서명 ──push──► publish/promote-stable-… ─► release stable
```

- **왜 릴레이인가:** acc-desktop 은 private 이고 그 `GITHUB_TOKEN` 은 다른 저장소에 쓸 수 없다.
  deploy key 는 acc-releases 에 git ref 를 push 할 수 있지만 Releases API 는 못 부른다. 그래서
  acc-desktop 이 `publish/...` 브랜치(acc-releases 기본 브랜치 위에 커밋 1개)를 push 하고, acc-releases 의 `publish.yml` 이 자기
  토큰으로 릴리즈를 만든 뒤 브랜치를 지운다.
- **서명:** 설치 파일과 `latest.json` 둘 다 primary minisign 키로 서명한다. 클라이언트는 매니페스트를
  파싱하기 **전에** 서명을 검증하고(primary 또는 break-glass), 내려받은 설치 파일도 다시 검증한다.
  acc-releases 쪽은 아무것도 서명하지 않으며 신뢰할 필요도 없다.
- **Authenticode 없음:** 사내 전용 앱이라 유료 코드 서명 인증서를 쓰지 않는다(§9).

## 2. 채널과 엔드포인트

| 채널 | 매니페스트 (클라이언트가 읽는 곳) | 무엇이 들어가나 |
|---|---|---|
| `stable` (기본) | `https://github.com/minimirror1/acc-releases/releases/download/stable/latest.json` | `vX.Y.Z` 태그, 또는 promote |
| `canary` | `https://github.com/minimirror1/acc-releases/releases/download/canary/latest.json` | `vX.Y.Z-rc…` / `vX.Y.Z-canary…` 태그 |

서명은 같은 릴리즈의 `latest.json.minisig`. 설치 파일은 버전별 릴리즈
`releases/download/vX.Y.Z…/ACC_<버전>_x64-setup.exe` 에 한 번 올라가고, 채널 릴리즈 `stable` /
`canary` 의 매니페스트만 교체된다.

- **고정 태그를 쓰는 이유:** `releases/latest/download/...` 는 prerelease 를 건너뛰고 "가장 최근에
  게시된" 릴리즈를 따라가서 순서에 민감하다. 채널마다 고정 태그를 두면 promote / 롤백이 그 릴리즈의
  자산 두 개를 바꾸는 일로 끝난다.
- 같은 목록이 세 곳에 있고 테스트가 묶는다: `acc-update` `DEFAULT_ENDPOINTS` / `CANARY_ENDPOINTS`,
  `tauri.conf.json` `plugins.updater.endpoints` (stable), 매니페스트의 `acc.endpoints`
  (`make-manifest.mjs`).
- **클라이언트 채널**은 기본 `stable` 이고, 앱과 런처(`--check-only` 포함)가 같은 함수
  (`acc-update` `endpoints::client_channel`)로 정한다. 위에서부터 먼저 유효한 값이 이긴다:
  1. 환경 변수 `ACC_UPDATE_CHANNEL`
  2. `<data_dir>/update-endpoints.json` 의 `"channel"` 필드 — **앱의 채널 설정이 바로 이 단계다**
     (설정 › 앱 › 업데이트 카드의 채널 선택, Phase 6). 사람이 직접 넣어도 된다. 예:
     `{"endpoints":["…/canary/latest.json"],"channel":"canary"}`
  3. `stable`

  유효한 값은 `stable` / `canary` 뿐이다(앞뒤 공백 무시, 대소문자 무시). 빈 값이나 다른 값은 무시하고
  (앱은 `tracing` 경고, 런처는 로그에 `warning:`) 다음 단계로 넘어간다. `channel` 이 없는 기존 파일은
  예전과 똑같이 읽고 쓰며, 문자열이 아닌 `channel` 도 엔드포인트 목록을 망가뜨리지 않는다. 클라이언트가
  매니페스트의 `acc.endpoints` 로 파일을 다시 쓸 때 `channel` 은 그대로 남는다.
  정해진 채널은 `policy::decide` 의 채널 비교(`ChannelMismatch`)와 컴파일된 기본 엔드포인트 선택
  (`default_endpoints_for`: `canary` → `CANARY_ENDPOINTS`) 둘 다에 쓰인다. 기억한 엔드포인트가 여전히
  먼저 시도되므로, 채널을 바꿀 때는 `update-endpoints.json` 의 `endpoints` 도 그 채널 URL 로 맞춰야 한다
  (캐시가 채널별이 아님; 다른 채널의 서명된 매니페스트가 먼저 오면 `ChannelMismatch` 로 끝난다).
- **앱의 채널 설정 (Phase 6)**: 새 단계를 더하지 않고 2단계 파일을 쓴다. 그래서 런처(`--check-only`
  포함)는 별도 설정 없이 같은 `client_channel` 로 따라온다.
  - 저장(`updater_set_channel` → `endpoints::set_client_channel`): `update-endpoints.json` 을 원자적으로
    (임시 파일 + rename) 다시 쓴다 — `"channel"` 은 고른 값, `"endpoints"` 는 그 채널의 컴파일된 목록
    (`default_endpoints_for`) 으로 **둘 다 교체**한다(위의 `ChannelMismatch` 방지). 파일이 없거나 깨져
    있어도 새로 쓴다(어차피 두 필드를 모두 바꾸므로 남길 것이 없다; 알 수 없는 필드는 원래 저장 때처럼
    남기지 않는다). `stable` / `canary` 가 아니면 거부하고 파일을 건드리지 않는다. 다음 검증된 매니페스트의
    `acc.endpoints` 가 평소처럼 `endpoints` 를 다시 바꾸고, `channel` 은 남는다.
  - 확인이나 설치가 진행 중이면 거부한다(옛 채널에서 받은 확인이 새 엔드포인트를 덮어쓰지 않게). 저장 후
    이전 확인이 제안한 업데이트(옛 채널 것)는 버리고, 새 채널로 백그라운드 확인을 한 번 돌린다(결과는
    `updater://status`).
  - 화면(`UpdateCard`)은 `updater_channel_status` 의 `{channel, source, envLocked}` 를 보여 준다
    (`source`: `env` / `endpointsFile` / `default`). 유효한 `ACC_UPDATE_CHANNEL` 이 있으면 1단계가
    이기므로 선택이 꺼지고 이유를 표시한다(환경 변수를 지우고 앱을 다시 시작해야 바뀜). 무효한 환경 변수는
    잠그지 않는다. `canary` 에는 사전 배포(pre-release) 경고를 붙인다.
- 매니페스트의 플랫폼 키는 **`windows-x86_64-nsis` 하나**다. MSI 로 설치된 PC 는 NSIS 설치 파일을
  받지 않는다(업데이트 없음 = 안전한 쪽).
- 교체 순간(`--clobber` 는 지우고 올린다) 몇 초 동안 404 나 새 json + 옛 서명 조합이 보일 수 있다.
  클라이언트는 그 확인을 실패로 기록하고 백오프 후 다시 본다. 설치는 일어나지 않는다.

## 3. 태그 하나가 하는 일 (예: `v1.1.20-rc.1`)

사전 조건: `tauri.conf.json` / `package.json` 의 `version` 이 **`1.1.20`** (prerelease 꼬리는 태그에만
붙인다; 체크인 버전은 3자리 semver 그대로 — `release-config.test.ts`).

1. `git tag v1.1.20-rc.1 && git push origin v1.1.20-rc.1` → `release.yml` (태그 `v*` 에서만 실행,
   job 에 `if: startsWith(github.ref, 'refs/tags/v')`). windows-latest job **하나**가 빌드부터 릴레이까지
   모두 한다 — Actions artifact 를 쓰지 않는다(rc.13 에서 artifact 저장 용량 초과로 실패했었다).
2. **빌드 단계 (pwsh, `app/`)**
   - `make-manifest.mjs tag-info`: version `1.1.20-rc.1`, channel `canary`. 체크인 버전이 1.1.20 이
     아니거나, `-rc`/`-canary` 가 아닌 prerelease(`-beta` 등)거나, `+build` 가 붙으면 **실패**.
   - `pnpm tauri build --ci --bundles nsis --config <임시 파일>`: 임시 설정은
     `version = 1.1.20-rc.1` 과 `certificateThumbprint = null`(signtool 호출 안 함).
     `createUpdaterArtifacts: true` 와 `TAURI_SIGNING_PRIVATE_KEY(_PASSWORD)` 로 설치 파일 옆에
     `.sig` 가 생긴다(trusted comment 에 `version:1.1.20-rc.1`). Tauri 는 개인 키가
     `plugins.updater.pubkey` 와 짝인지 확인한다.
   - `ACC_1.1.20-rc.1_x64-setup.exe` + `.sig` 로 이름을 바꿔 `$RUNNER_TEMP/release` 에 모으고
     `$RUNNER_TEMP/stage/release` 로 복사한다(MSI 는 만들지 않는다).
3. **게시 단계 (같은 job, Git Bash, 저장소 루트)** — `scripts/release-tools/*.sh` 는 `.gitattributes` 로
   LF 체크아웃(러너의 `core.autocrlf=true` 대비). promote.yml 은 같은 스크립트를 ubuntu 에서 돌린다.
   - `fetch-channel.sh canary`: 현재 canary 매니페스트를 받는다. 404 = 처음(previous 없음),
     200 이 아니면 **실패**(네트워크 오류로 previous 가 조용히 빠지지 않게).
   - `make-manifest.mjs release`: 설치 파일 `.sig` 를 컴파일된 키로 검증하고 서명된 버전이 1.1.20-rc.1
     인지 확인한 뒤 `latest.json` 을 쓴다:
     `acc = {schema 1, channel canary, force false(§3.1 로 켤 수 있음), kill_switch false, rollout_percent 100,
     previous = 현재 canary 가 더 낮은 버전이면 그것(아니면 그 매니페스트의 previous), endpoints = canary}`.
     현재 매니페스트는 서명을 검증한 뒤에만 쓴다. `pub_date` 는 지금이며 현재 것보다 새로워야 한다.
   - `sign-manifest.sh`: `tauri signer sign` → `.sig`(base64) 를 풀어 `latest.json.minisig`(표준
     minisign 형식)로 두고, `make-manifest.mjs verify` 로 **컴파일된 키**에 대해 재검증한다. CI
     secret 이 primary 가 아니면 여기서 멈춘다.
   - `relay.sh publish/v1.1.20-rc.1`: `publish.json {tag, channel}` + `release/*` + `channel/*` 를
     acc-releases 기본 브랜치를 얕게 clone 한 위에 커밋 1개로 얹어 push (deploy key, github.com
     ed25519 호스트 키 고정). orphan 이 아닌 이유: GitHub 는 push 된 커밋 트리의 워크플로 파일로
     push 트리거를 돌리므로, 브랜치에 기본 브랜치의 `.github/workflows/publish.yml` 이 있어야 한다.
     스테이징 디렉터리에 `.github/` 가 있으면 멈춘다.
4. **acc-releases `publish.yml`**: prerelease 릴리즈 `v1.1.20-rc.1` 생성(설치 파일 + `.sig`) →
   `canary` 릴리즈(없으면 생성)의 `latest.json` / `latest.json.minisig` 교체 → 브랜치 삭제.
5. **canary PC**: 다음 확인(시작 10초 후, 이후 4시간마다)에서 서명 검증 → 1.1.20-rc.1 이 더 새로우므로
   "업데이트 가능"(§3.1 로 강제하지 않았으면 강제 아님) → 사용자가 설치. stable PC 는 canary 매니페스트를 읽지 않는다.

`v1.1.20` 같은 일반 태그는 같은 경로로 **stable 에 바로** 게시된다(버전 릴리즈는 "Latest" 로 표시).
보통은 rc 를 canary 에서 써 본 뒤 promote 하거나 일반 태그를 민다.

### 3.1 태그 릴리즈를 강제 업데이트로 게시하기 (`release-flags.json`)

태그 릴리즈의 `acc.force` 는 기본 `false` 입니다. 저장소 루트의 `release-flags.json` 으로 **버전 하나만** 강제할 수
있습니다.

```json
{ "version": "1.1.20-rc.26", "force": true }
```

`release.yml` 의 "Release flags" 단계(`make-manifest.mjs release-flags`)가 이 파일을 읽습니다. `force` 가 `true` 이고
`version` 이 태그의 버전과 **정확히** 같을 때만 매니페스트를 `--force` 로 씁니다(양쪽의 앞 `v` 는 무시합니다).

| 파일 상태 | 결과 |
|---|---|
| 파일 없음 | 강제하지 않습니다 |
| 버전 일치, `force: true` | 강제합니다 |
| 버전 일치, `force: false` | 강제하지 않습니다 |
| 버전 불일치 (예: 파일은 rc.26, 태그는 rc.27) | 강제하지 않습니다 |
| JSON 오류, 타입 오류, `version` / `force` 누락, semver 가 아닌 버전, 알 수 없는 키 | **job 이 실패합니다** (빌드 전) |

**다음 canary 를 강제하는 방법**

1. `release-flags.json` 의 `version` 을 게시할 태그의 버전(예: `1.1.20-rc.27`)으로, `force` 를 `true` 로 바꿉니다.
2. 커밋한 뒤 **그 커밋에** 태그를 붙여 push 합니다. 워크플로는 태그가 가리키는 커밋의 파일을 읽습니다.
3. "Write latest.json" 단계 로그에 출력된 매니페스트에서 `"force": true` 를 확인합니다. 버전을 잘못 적으면 실패
   없이 강제되지 않은 채 게시됩니다.

**강제를 멈추는 방법**

- 다음 릴리즈부터: 아무것도 바꾸지 않아도 됩니다(버전이 달라집니다). `force: false` 로 바꾸거나 파일을 지워도 됩니다.
- 이미 게시한 강제 canary: Promote 는 stable 만 쓰므로, 강제하지 않는 새 rc 태그를 게시해 canary 매니페스트를
  교체합니다. 이미 설치한 PC 는 되돌아가지 않습니다(§5).

**주의**

- 강제 업데이트는 rollout 과 관계없이 이 버전보다 낮은 모든 canary PC 에 적용되며, 사용자에게 묻지 않고 설치합니다
  (런처의 `--check-only` 동작은 §10 에 있습니다).
- 같은 규칙이 일반 태그(`vX.Y.Z`)에도 적용됩니다. 파일의 버전이 그 태그와 같으면 **stable 전체**가 강제됩니다.
- Promote 는 이 파일을 읽지 않습니다. stable 의 강제 여부는 Promote 의 `force` 입력으로만 정합니다.

## 4. Promote (canary → stable) 와 단계적 롤아웃

Actions ▸ **Promote to stable** ▸ Run workflow (기본 브랜치에서만; 다른 ref 면 job 이 건너뛴다).

| 입력 | 의미 |
|---|---|
| `version` | source 매니페스트의 버전과 **정확히** 같아야 한다 (예: `1.1.20-rc.1`) |
| `rollout_percent` | 0–100. PC 별 고정 버킷(pc_id 해시) 기준. `0` = 일시정지 |
| `source` | `canary`(promote) 또는 `stable`(stable 의 롤아웃/플래그만 바꿀 때) |
| `force` | `acc.force` — 묻지 않고 설치 |
| `min_version` | 이보다 낮은 클라이언트는 강제 설치(롤아웃 무관). 비우면 없음 |
| `kill_switch` | §6 |

하는 일: source 와 현재 stable 매니페스트를 받아 **둘 다 서명 검증** → 같은 설치 파일 / 서명을
가리키는 stable 매니페스트를 새로 쓴다(`channel stable`, 새 `pub_date`, `previous` = 현재 stable 이
더 낮으면 그것, 같은 버전이면 그 매니페스트의 previous 유지) → 재서명 → `publish/promote-stable-…`
브랜치로 릴레이. 설치 파일은 다시 빌드하지 않는다(canary 에서 검증한 바이트 그대로).

예: 10% → 하루 관찰 → 50% → 100%. 매번 `source = stable` 로 다시 실행하면 된다.

## 5. 롤백 — 실제로 일어나는 일

클라이언트는 **매니페스트의 `version` 때문에 다운그레이드하지 않는다** (`policy::decide`). 그래서
설계 메모에 있던 "version 과 previous 를 맞바꾸기"는 하지 않는다: `previous` 는 `version` 보다
낮아야 해서(파서가 거부) 맞바꾸면 version 이 내려가고, 이미 새 버전인 PC 는 "최신"으로 판단해
아무 일도 일어나지 않는다.

| 상황 | 할 일 |
|---|---|
| 나쁜 빌드가 퍼지는 중 | **일시정지**: Promote, `source = stable`, 같은 `version`, `rollout_percent = 0`. 아직 안 받은 PC 는 받지 않는다. previous 는 유지된다. canary 라면 고친 rc 를 새 태그로 민다 |
| 새 버전이 실행 중 계속 죽는다 | 자동: 연속 실패 2회 → safe mode → 그 PC 가 **`acc.previous` 로 롤백**(더 새로운 수정판이 있으면 그것을 먼저). 매니페스트에 previous 가 있어야 한다 — 파이프라인이 자동으로 채운다 |
| 전체를 이전 동작으로 되돌려야 한다 | **roll forward**: 이전 코드를 새 버전 번호(예: 1.1.21)로 태그해서 게시. 필요하면 `min_version` / `kill_switch` 로 강제 |

버전 릴리즈(`v…`)는 지우지 않는다 — `previous` 와 오프라인 설치의 근거다.

## 6. Kill switch

범위는 **`BelowManifestVersion`** (`policy::KILL_SWITCH_SCOPE`, owner 결정): `kill_switch: true` 인
매니페스트는 그 `version` **보다 낮은** 클라이언트만 멈춘다. 그런 PC 는 백그라운드 서비스를 멈추고
"업데이트 필요" 상태로 그 `version` 을 자동 설치한다(전송 / 릴레이 잠금 해제 중에는 끝날 때까지 기다림).
이미 그 버전 이상인 PC 는 영향이 없다.

순서: (1) 고친 빌드를 태그로 게시(stable 이면 promote 까지) → (2) Promote, `source = stable`,
같은 `version`, `kill_switch = true`(필요하면 `rollout_percent = 100`). 나쁜 빌드 자체를 `version` 으로
둔 채 스위치를 켜면 그 빌드보다 낮은 PC 가 나쁜 빌드로 강제 업데이트되니 하지 않는다.

## 7. 키 보관 (custody) 과 백업

| 무엇 | 어디 | 비고 |
|---|---|---|
| primary 공개 키 (key id `6B48037F278A2CEF`) | `app/src-tauri/crates/acc-update/keys/primary.key.pub`, `tauri.conf.json` `plugins.updater.pubkey` | 공개해도 됨. 두 값이 같아야 함(테스트) |
| break-glass 공개 키 (`65B137035F34AF13`) | `.../keys/breakglass.key.pub` | 앱에 컴파일됨 |
| primary 개인 키 + 암호 | GitHub secrets `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` + 오프라인 백업 | CI 는 release / promote job 에서만 읽는다 |
| break-glass 개인 키 + 암호 | **오프라인만**. CI 에 절대 넣지 않는다 | |
| acc-releases deploy key (ed25519 개인 키) | GitHub secret `ACC_RELEASES_DEPLOY_KEY` | 공개 쪽은 acc-releases 의 write deploy key |

**빌드 박스의 원본:** 키는 `/home/box/secrets/acc-update/` 에서 생성되었다. 파일 이름은
`tauri signer generate` 관례대로 `primary.key` / `primary.key.pub`, `breakglass.key` /
`breakglass.key.pub` (+ 암호, deploy key 쌍)이다 — 이 문서를 쓴 작업은 그 디렉터리를 읽지 않았으니
실제 목록은 owner 가 `ls` 로 확인할 것. **내용을 출력하거나 저장소 / 채팅 / 이슈에 붙이지 않는다.**

**owner 할 일 (한 번):**

1. 위 디렉터리의 개인 키 두 개와 각 암호, deploy key 개인 키를 **오프라인 USB** 에 복사하고 금고에
   보관한다.
2. 같은 것을 **회사 비밀번호 관리자**에 첨부 / 기록한다(primary 와 break-glass 는 다른 항목으로).
3. 두 백업에서 복원이 되는지 확인한 뒤 빌드 박스 사본을 지울지 정한다(남긴다면 접근 권한 0600 유지).

primary 개인 키를 잃으면 **설치된 모든 PC 가 업데이트를 받지 못한다** — break-glass 가 그 대비다.

### Break-glass 절차 (primary 유실 / 유출 시에만)

앱은 매니페스트를 primary 또는 break-glass 로 검증하고, 그 매니페스트를 서명한 키로 설치 파일을
검증한다(`Configured::pubkey_for`). 따라서 break-glass 로 서명한 매니페스트 + 설치 파일은 기존 PC 가
받는다.

1. 오프라인 머신에서 새 primary 키쌍을 만든다(`pnpm tauri signer generate -w new-primary.key`).
2. 새 공개 키로 `keys/primary.key.pub` 와 `tauri.conf.json` `pubkey` 를 바꾸고(유출이면 옛 primary 를
   `COMPILED_PUBKEYS` 에서 뺀다), 버전을 올린다.
3. **오프라인 머신에서** 빌드하고 break-glass 개인 키로 서명한다: `createUpdaterArtifacts: false` 로
   `pnpm tauri build --bundles nsis` (release.yml 과 같은 version / thumbprint 덮어쓰기), 설치 파일을
   `ACC_<버전>_x64-setup.exe` 로 바꾼 뒤 `pnpm tauri signer sign -f breakglass.key --app-version <버전>
   <설치 파일>`, `make-manifest.mjs release …`, `pnpm tauri signer sign -f breakglass.key latest.json`
   → `base64 -d latest.json.sig > latest.json.minisig`. `make-manifest.mjs verify` 가
   `key=65B137035F34AF13` 를 출력하는지 확인.
4. acc-releases 에 직접(웹 UI 또는 owner 의 `gh`) 버전 릴리즈와 채널 매니페스트를 올린다.
5. GitHub secret 을 새 primary 로 바꾼다. 이후 릴리즈는 평소대로 CI.

### 정기 교체 (rotation)

두 번의 릴리즈가 필요하다: 릴리즈 N 은 **옛 키로 서명**하되 새 공개 키를 `COMPILED_PUBKEYS` 에 추가해
배포한다. 기기 대부분이 N 이상이 된 뒤(하트비트의 `sw_version`) `tauri.conf.json` / `keys/primary.key.pub`
를 새 키로 바꾸고 secret 을 교체해 N+1 을 새 키로 서명한다. `release-config.test.ts` 와 `config.rs`
테스트의 key id golden 값도 그때 함께 바꾼다.

## 8. 릴레이 설치 (한 번, owner 승인 후)

1. `release-relay/acc-releases/.github/workflows/publish.yml` 을 acc-releases `main` 의
   `.github/workflows/publish.yml` 로 복사한다. **기본 브랜치에 계속 둬야 한다** — 릴레이 브랜치는
   기본 브랜치 위의 커밋이라 그 시점 기본 브랜치의 `publish.yml` 로 실행된다.
2. acc-releases ▸ Settings ▸ Actions ▸ General ▸ Workflow permissions = **Read and write**.
3. acc-releases ▸ Settings ▸ Deploy keys 에 acc-desktop `ACC_RELEASES_DEPLOY_KEY` 의 공개 키가
   **Allow write access** 로 있는지 확인.
4. (권장) acc-desktop 에 GitHub Environment(예: `release`, required reviewer)를 만들고 세 secret 을 그
   환경으로 옮긴 뒤 release / promote job 에 `environment: release` 를 붙인다 — 지금은 repo secret 이다.

설치 전에도 태그 빌드는 `publish/<tag>` 브랜치까지 push 한다. 그 브랜치에는 `publish.yml` 이 없으므로
설치 후 태그 워크플로를 re-run 해야(기본 브랜치를 다시 clone 해 얹는다) 게시된다. 여러 게시가 동시에 몰리면 acc-releases 의
`concurrency: publish` 가 대기 중인 하나만 남기므로, 남은 `publish/...` 브랜치는 re-run 으로 처리한다.

## 9. SmartScreen / 백신 (Authenticode 없음)

설치 파일은 minisign(업데이터) 으로만 서명되고 **Windows 코드 서명은 없다**(owner 결정: 사내 전용,
유료 인증서 없음). 그 결과:

- **수동 설치**(브라우저로 받은 `.exe`): SmartScreen 이 "Windows의 PC 보호" 를 띄운다. **추가 정보 ▸
  실행** 을 누르면 된다. 파일 속성 ▸ 일반 ▸ **차단 해제**(Unblock) 를 먼저 체크해도 된다.
  PowerShell: `Unblock-File .\ACC_1.1.20_x64-setup.exe`.
- **자동 업데이트**: 앱이 직접 받은 파일에는 Mark-of-the-Web 이 없어 SmartScreen 은 보통 뜨지 않지만,
  백신 휴리스틱이 서명 없는 설치 파일을 막을 수 있다. 증상: 업데이트 카드의 설치 단계 오류, 설치
  프로그램이 뜨지 않음. 조치: 백신 예외에 설치 폴더(사용자 단위 NSIS 설치)와 `%TEMP%` 의 업데이트
  설치 파일을 추가하거나, 백신 콘솔에서 해당 파일을 허용 / 오탐 신고. 급하면 버전 릴리즈에서
  `ACC_<버전>_x64-setup.exe` 를 받아 수동 설치한다(위 SmartScreen 절차).
- 무결성은 minisign 으로 보장된다(바이트가 바뀌면 앱이 설치를 거부). Authenticode 가 더하는 것은
  발행자 신원 표시와 SmartScreen 평판뿐이다. 나중에 도입하면 `release.yml` 의
  `certificateThumbprint = null` 덮어쓰기만 바꾸면 된다.

## 10. 런처 (`crates/acc-launcher`, Option B)

앱이 아예 뜨지 않아도 업데이트로 고칠 수 있게 하려는 별도 실행 파일(`acc-launcher.exe`). Tauri/WebView 의존성은 없다.
슬라이스 단위로 만든다(4a–4f). **현재는 4a(passthrough), 4b(크래시 카운트·safe mode·재시작·행 감시), 4c(종료 코드 75 설치·`--check-only`), 4d(캐시한 설치 파일로 복구·롤백), 4e(WebView2 확인·bootstrapper), 4f(`--self-test`·`--version`·런처 자신의 `.old` 교체)** 가 모두 있다. Phase 5a 부터 설치 파일에
`acc-launcher.exe` 로 들어가고(아래 "설치 파일에 넣기"), 5b 부터 바로가기와 예약 작업이 런처를 실행한다(아래 "NSIS 훅").

4a 가 하는 일:

- 런처와 같은 폴더의 `animatronics-control-center.exe`(`tauri.conf.json` `mainBinaryName`, Cargo 패키지 이름과 같게 고정)를
  실행한다. 그 파일이 없고 예전 이름 `Animatronics Control Center.exe` 만 있으면 그것을 실행하고 로그에 남긴다.
  `ACC_LAUNCHER_APP_EXE` 가 있으면 그것이 언제나 우선한다.
  `--launcher-` 로 시작하는 인자만 빼고 나머지 인자는 그대로 넘긴다. 그다음 앱이 끝날 때까지 기다렸다가 **앱의 종료 코드로 그대로 종료**한다.
  앱을 실행조차 못 하면(파일 없음 등) 런처는 코드 `70` 으로 종료하고 이유를 로그에 남긴다.
- Windows: 앱을 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` Job Object 에 넣는다. 그래서 런처가 죽으면 앱도 함께 죽는다.
  릴리즈 빌드는 콘솔 창이 없다.
- 로그: `<data_dir>/logs/launcher.log`(`data_dir` 는 앱과 같은 `%LOCALAPPDATA%\com.animatronics.controlcenter`).
  시작(pid, exe, 인자)과 종료(코드 또는 signal, 수명)를 한 줄씩 남긴다. 1 MB 를 넘으면 `launcher.log.1` 로 돌린다.
- 덮어쓰기(테스트·수동 확인용): `ACC_LAUNCHER_APP_EXE`(앱 경로), `ACC_LAUNCHER_DATA_DIR`(데이터 폴더).
- 종료 코드 `75`(`acc_update::EXIT_INSTALL_UPDATE`, "업데이트를 받아 두었으니 설치해 달라")는 4c 에서 처리한다(아래).

4b 가 하는 일(`supervise.rs`, `watchdog.rs`):

- 앱과 같은 `<data_dir>/launch-state.json`(`acc_update::launch_state`)을 쓴다. 비교하는 버전은 빌드 때
  `tauri.conf.json` `version` 에서 컴파일해 넣은 값(`paths::APP_VERSION`)이다. 런처와 앱은 같은 설치 파일로
  배포되고, 앱이 `launch-state.json` 에 쓰는 버전도 같은 값이다. exe 버전 리소스는 읽지 않는다. 버전이 다르면
  (예: 4f 에서 예전 런처가 남은 경우) 런처는 crash loop 를 예측하지 않고, 앱 스스로의 판단과 재시작 상한에 맡긴다.
- 실행 전: 앱이 할 `record_start` 를 사본에 똑같이 해 보고 `safe_mode::decide` 가 crash loop
  (`SAFE_MODE_FAILURES` = 2회 연속)라고 하면 `--safe-mode` 를 붙여 실행한다.
- 종료 후 판정: 코드 0 → 끝(재시작 없음). 75 → 그대로 넘김. 그 밖의 코드나 signal 은 이번 실행에 대한 앱의 기록으로 판정한다
  (`last_start` 가 바뀌었으면 앱이 기록한 것). `failed` 는 앱의 panic hook 이 이미 셌으므로 다시 세지 않는다.
  `started`(보고 없이 죽음)는 런처가 `failed` 로 바꾼다. 앱도 다음 시작 때 어차피 1회로 세므로 합계는 같다.
  `healthy`·`clean_exit` 는 세지 않는다. 기록이 없으면(앱이 `setup` 전에 죽음) 30 초(`FAST_FAILURE`) 안에
  끝난 경우만 실패로 보고, 앱이 썼을 내용(`record_start` + 실패)을 런처가 대신 쓴다. 상세 문구는
  `launcher: exit code N after Xs` 이다.
- 재시작: 실패로 센 경우에만, 실행 한 번에 최대 3회(`MAX_AUTO_RESTARTS`), 2·4·8 초 간격으로 다시 실행한다. 두 번
  연속 실패하면 세 번째는 `--safe-mode` 로 뜬다. safe mode 실행이 실패하면(직접 `--safe-mode`/`ACC_SAFE_MODE` 로 띄운
  경우 포함) 더 재시작하지 않는다. 그 이후의 복구는 4c/4d 에서 한다.
- 행 감시: 앱이 `<data_dir>/heartbeat`(`acc_update::launch_state::HEARTBEAT_FILE`)를 30 초(`HEARTBEAT_INTERVAL`)마다 갱신한다
  (5d 부터, 아래 "앱 쪽 핸드오프·heartbeat"). 런처는 1 초마다 수정 시각을 보고, 이번 실행 중
  한 번이라도 바뀐 뒤 5 분(`HEARTBEAT_STALL`) 동안 바뀌지 않으면 앱을 죽이고(job object 가 자식 프로세스까지 정리)
  실패 1회로 센 뒤 재시작한다. 이번 실행 중 파일이 한 번도 바뀌지 않으면 감시는 꺼져 있으므로 지금 버전의 앱은 죽지 않는다.
- 데이터 폴더를 못 찾으면 4a 와 같이 한 번만 실행하고 세지 않는다.
- job object 에는 앱만 들어간다. 4c 의 설치 파일은 런처가 직접 띄우고 끝날 때까지 기다리므로 job 밖에 있고
  `KILL_ON_JOB_CLOSE` 의 영향을 받지 않는다.
- 테스트: `cargo test -p acc-launcher`. TEST-ONLY 가짜 앱(`tests/support/fake_child.rs`)이 실행마다 정해진 대로
  종료·panic 기록·healthy 기록·heartbeat 후 멈춤을 하고, 시간은 가짜 시계라 백오프와 5 분 감시가 밀리초 안에 끝난다.
  Windows CI(`windows-build.yml`)도 같은 테스트를 돌린다.

4c 가 하는 일(`install.rs`, `check.rs`, `lock.rs`, 계약은 `acc_update::handoff`):

- **핸드오프 계약**(앱은 5d 부터 쓴다, 아래 "앱 쪽 핸드오프·heartbeat"): 다운로드한 쪽이 `handoff::stage` 로
  `<data_dir>/updates/<version>-setup.exe`, `<version>-setup.exe.sig`(tauri 서명 = minisign `.sig` 텍스트의 base64),
  마지막으로 `pending-update.json` `{version, installer, sig, written_at, rollback}` 을 쓴다. 설치 파일은 `.part` 로 쓴 뒤
  이름을 바꾼다. `rollback` 은 정책이 `acc.previous` 를 고른 경우에만 true 이고, 그때만 더 낮은 버전이 허용된다.
- **설치**(`install_pending`): 마커를 읽고 다시 검증한다 — 파일 이름이 `updates/` 안의 평범한 이름인지(`/`, `\`, `:`,
  `..`, 밖으로 나가는 symlink 거부), 서명이 신뢰 키(컴파일된 primary + break-glass, `COMPILED_PUBKEYS`)인지, 버전이 설치된
  것보다 높은지. 하나라도 실패하면 실행하지 않고 마커를 지우고 `update-history.json` 에 남긴다. 통과하면 마커를 **먼저** 지우고
  (설치가 죽어도 무한 재시도하지 않게; 복구는 4d), 앱이 1 시간 안에 만든 snapshot 이 없으면 `backups/<현재 버전>/` 을
  만들고, NSIS 설치 파일을 `/P /UPDATE` 로 실행해 기다린다. tauri-plugin-updater 의 `installMode: "passive"` 와 같은
  인자이고, `/R`(설치 후 앱 재시작)은 빼서 런처가 직접 다시 띄운다. 결과(종료 코드)는 `update-history.json` 에 남는다.
- **언제 설치하나**: 앱이 75 로 끝났을 때(설치 후, 성공이든 실패든 앱을 다시 띄운다. 75 는 일부러 끝낸 것이므로 앱이
  `started` 로 남겨 두었으면 런처가 `clean_exit` 로 바꿔 실패로 세지 않는다. 한 번 실행에 최대 3회
  `MAX_INSTALL_HANDOFFS`), 그리고 런처가 시작할 때 이미 준비된 업데이트가 있으면 앱을 띄우기 전에.
- **실행 중 표시**: 앱을 감시하는 동안 런처는 `<data_dir>/launcher.lock` 에 OS 파일 잠금을 잡는다. 런처가 죽으면 OS 가
  풀어 주므로 오래된 잠금이 남지 않는다. 잠금을 못 잡은 두 번째 런처는 설치하지 않는다(75 는 4b 처럼 그대로 넘김).
  launch-state 는 정상 종료 후에도 `healthy` 로 남아 실행 여부를 알 수 없어서 쓰지 않았다.
- **`--check-only`**(Phase 5 예약 작업용): 앱을 띄우지 않는다. 앱과 같은 순서로 확인한다 — 기억한 엔드포인트 → 클라이언트
  채널(§2, 앱과 같은 `client_channel`)의 기본 엔드포인트, 서명된 manifest, `policy::decide`(kill switch, min_version,
  rollout; `pc_id` 는 `backend-settings.json` 의 `backendPcId` 만 읽는다) → `status::interpret`. 정책이 설치할 것이 있다고
  하면(사용자 확인을 기다리는 "제안" 업데이트도 포함 — 예약 작업에는 누를 사람이 없다) 설치 파일을 받아(최대 256 MB,
  `handoff::MAX_INSTALLER_BYTES`) **쓰기 전에** 서명을 확인하고 stage 한다. 같은 버전이 이미 stage 되어 있으면 다시 받지 않는다.
  **바로 설치하는 것은 강제 업데이트뿐이다**(5b 정책, `InstallPlan::automatic` — `acc.force`, `min_version`, kill switch,
  crash-loop fix, `acc.previous` 롤백). 강제가 아니면 stage 만 하고 런처가 다음에 앱을 띄우기 전에 설치한다. 강제라도
  잠금이 잡혀 있으면(앱 실행 중) 그 밑에서 설치하지 않고 stage 만 한다(그 런처가 다음 시작 때 또는 앱의 75 때 설치).
  잠금이 없으면 바로 설치하고 앱은 띄우지 않는다. `CheckEnd::Staged { forced }` 로 구분한다.

  | 정책 결과 | 앱 실행 안 함(잠금 없음) | 앱 실행 중(`launcher.lock` 잡힘) |
  |---|---|---|
  | 강제(`acc.force`, `min_version` 미만, kill switch, crash-loop fix, `acc.previous` 롤백) | 받아서 **바로 설치**, 앱 안 띄움 | stage 만 |
  | 제안(강제 아님) | stage 만 — 다음 런처 시작 때 앱보다 먼저 설치(4c) | stage 만 |
  | 이미 같은 버전이 stage 되어 있고 서명 확인 통과 | 다시 받지 않음(위 두 줄대로 계속) | 다시 받지 않음 |
  | 더 새 버전 | 이전 marker 와 그 파일(설치된 적 없는 버전)을 지우고 새 버전 stage | 같음 |
  | 설치할 것 없음(채널이 내려감, rollout 축소 등) | stage 된 것을 철회: marker 삭제, 설치 버전보다 높으면 파일도 삭제 | 같음 |
  | 확인 실패(네트워크, 서명, 오래된 manifest) | stage 된 것은 그대로 | 같음 |

  철회·대체(5c, `check::withdraw_staged`)는 마지막으로 검증된 manifest 기준이다. 설치된 적 없는 버전의 파일을 지우는 이유:
  남아 있으면 더 새 버전 설치 후 캐시(4d)에서 "이전 버전"으로 보여 롤백 대상이 된다. 설치 버전보다 낮은 버전(롤백 marker)은
  marker 만 지우고 캐시 파일은 둔다.
  종료 코드: 확인·설치 성공(업데이트 없음 포함) 0, 실패 70.
- 알려진 한계: 런처 없이 뜬 앱(완료 페이지의 "실행", `/R`, 앱 exe 를 직접 실행 — 아래 "NSIS 훅")은 잠금을 잡지 않으므로
  그동안 예약 작업이 **강제** 업데이트를 바로 설치할 수 있고, 그때 NSIS 가 앱을 종료한다. 강제가 아닌 업데이트는 stage 만 한다.
- **버전**: `build.rs` 는 `ACC_VERSION` 이 있으면(비어 있지 않으면) 그것을, 없으면 `tauri.conf.json` `version` 을 넣는다
  (`src/build_version.rs`). `release.yml` 은 태그 버전(예: `1.1.20-rc.1`)을 `--config` override 로만 앱에 주므로 이렇게
  해야 두 버전이 같다. 그 빌드 단계의 `env` 에 `ACC_VERSION` 이 있고, 5a 부터 런처도 그 단계 안(`beforeBuildCommand`)에서 빌드된다.
- 테스트: 가짜 설치 파일(가짜 앱 바이너리)로 75 → 설치 → 재실행, 잘못된 서명·경로 탈출 거부, 실패한 설치 기록, 잠금 없는
  런처, 75 반복 상한; `--check-only` 는 127.0.0.1 로컬 서버 + 실제 `HttpFetcher` 로 stage(실행 중)·바로 설치(실행 안 함)·
  업데이트 없음·변조된 다운로드·크기 상한·같은 버전 재확인(재다운로드 없음)·더 새 버전으로 대체·정책 철회·롤백 marker
  철회 시 캐시 유지·확인 실패 시 유지, 그리고 stage 된 것을 다음 시작의 `install_pending` 이 설치하는 것까지. 키는 테스트 안에서 만든 TEST-ONLY 임시 키만 쓴다.
- 이 호스트에서의 Windows 확인: `reqwest`→`rustls`→`ring`(C 코드)을 MSVC 대상으로 빌드할 컴파일러가 없어서,
  `cargo clippy -p acc-launcher --target x86_64-pc-windows-msvc` 는 `/tmp` 복사본(`HttpFetcher` 만 같은 시그니처의 빈 구현,
  ring 쓰는 테스트 제외)에서 돌렸다. 실제 컴파일은 Windows CI 가 한다.

4d 가 하는 일(`recovery.rs`, `cache.rs`):

- **설치 파일 캐시**: `updates/` 에 남는 `<version>-setup.exe` + `.sig` 가 캐시다. 설치가 성공(종료 코드 0)할 때마다
  정리한다 — 설치된 버전, 그보다 낮은 버전 중 최신 2개(첫째가 "직전 버전"), `pending-update.json` 이 가리키는 버전만 남기고
  (`KEEP_INSTALLERS` = 3) 나머지(설치된 것보다 높은 버전 = 롤백해 온 실패 버전 포함)는 지운다. `.part` 와 다른 파일은 건드리지 않는다.
  "직전 버전" 은 설치된 버전보다 낮은 캐시 중 최신이다(캐시에는 이 경로로 설치된 버전만 들어오므로).
- **언제 복구하나**(잠금을 잡은 런처만): ① 현재 버전이 `SAFE_MODE_FAILURES`(2)회 실패한 뒤 safe mode 실행도 실패했을 때
  (`consecutive_failures > 2`, 같은 실행 안에서 바로, 또는 다음 런처 시작 때), ② 앱 exe 가 없거나 실행이 안 될 때(spawn 오류 —
  전원이 나가 반쯤 쓰인 설치. 4c 는 설치 전에 마커를 지우므로 다시 시도하지 않는다).
- **순서**: (1) `--check-only` 와 같은 확인·다운로드(`check::fetch_and_stage`; crash loop 이면 정책이 더 새 수정 버전, 없으면
  manifest 의 `acc.previous` 를 고른다) 후 설치. (2) 안 되면 캐시: crash loop 는 직전 버전부터 아래로, exe 없음은 **현재 버전**
  설치 파일 먼저, 그다음 아래로. 실행 전에 서명을 다시 확인하고(`handoff::verify_files`), 실패한 것은 건너뛰고 기록한다.
  설치 전 데이터 snapshot 은 4c 와 같다. (3) 그래도 안 되면 오류를 보여 준다 — Windows 는 `MessageBoxW`, 그 밖은 stderr.
  문구에 `launcher.log` 경로가 들어간다. 복구가 설치에 성공하면 그 버전으로 앱을 다시 띄운다.
- **상한**: 시도할 때마다 **실행 전에** `<data_dir>/launcher-state.json` 의 `recovery_attempts` 를 올린다. 앱이 healthy
  (또는 clean exit)로 기록될 때까지 최대 3회(`MAX_RECOVERY_ATTEMPTS`). 다 쓰면 시작 때는 복구 없이 safe mode 로 한 번 띄워 보고
  (손으로 고친 경우를 위해), 그 실행도 실패하면 오류를 보여 준다. 그래서 나쁜 캐시나 PC 를 죽이는 설치 파일이 무한 반복되지 않는다.
- **NSIS 다운그레이드**: tauri-cli 2.12.0 에 들어 있는 NSIS 템플릿을 확인했다. `/UPDATE` 이면 `PageLeaveReinstall` 이
  버전 비교와 상관없이 바로 `reinst_done` 으로 가므로(제거 없이 덮어쓰기), 낮은 버전도 `/P /UPDATE` 그대로 조용히 설치된다.
  `allowDowngrades`(v2 기본 true)는 대화형 페이지의 라디오 버튼만 바꾼다. 추가 인자는 필요 없다. **Windows 에서 확인할 것**:
  실제 다운그레이드 후 설치된 버전/바로가기, 높은 버전에만 있던 파일이 남는지(덮어쓰기라 남는다), `/UPDATE` 는 WebView2 설치를
  건너뛰므로 exe 없음 복구가 WebView2 없는 PC 를 고치지는 못한다는 점(4e), 같은 PC 에 MSI 판이 설치돼 있으면 템플릿이 MSI 제거를
  먼저 시도한다는 점.
- 서버에 같은 버전 설치 파일이 있어도 exe 없음 복구는 그것을 받지 않는다(정책이 "최신" 이라고 하면 캐시로 넘어간다). 필요하면 이후 작업.
- 테스트(`tests/recovery.rs`, 가짜 `Fetcher` 로 네트워크 없음): exe 없음 → 현재 버전 캐시로 재설치 후 실행, crash loop + 네트워크 없음 →
  직전 버전 설치 파일, 캐시 서명 불일치 → 건너뜀, 쓸 것 없음 → 오류(로그 경로), 서버의 `acc.previous` 롤백 우선, 시도 상한(같은 실행 안과
  다음 시작), healthy 후 초기화. 캐시 선택/정리는 `cache.rs` 표 테스트.

4e 가 하는 일(`webview2.rs`):

- 앱을 띄우기 **전에**(staged 설치·복구보다도 먼저) WebView2 Evergreen 런타임을 확인한다. EdgeUpdate 클라이언트
  `{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}` 의 `pv` 값을 `HKLM\SOFTWARE\WOW6432Node\…\Clients`, `HKLM\SOFTWARE\…\Clients`,
  `HKCU\Software\…\Clients` 순서로 읽는다. 값이 없거나 비었거나 `0.0.0.0` 이면 없음.
  Windows 밖에서는 항상 있음으로 본다.
- 없으면 런처 옆의 `MicrosoftEdgeWebview2Setup.exe`(5a `embedBootstrapper` + 5b 훅이 넣는다)를 `/silent /install` 로 실행해 기다리고 다시 확인한다.
  bootstrapper 의 종료 코드는 로그에만 남기고 판단은 두 번째 확인으로 한다. 앱의 job object 밖에서 런처가 직접 띄운다(4c 설치 파일과 같음).
- 그래도 없거나 bootstrapper 가 없으면 한국어+영어 `MessageBoxW`(다운로드 주소 https://go.microsoft.com/fwlink/p/?LinkId=2124703,
  이유, `launcher.log` 경로)를 보이고 앱을 띄우지 않고 코드 `69`(`EXIT_WEBVIEW2_MISSING`)로 끝낸다. `launch-state.json` 은
  건드리지 않으므로 실패로 세지 않고 safe mode·복구도 일어나지 않는다(복구의 `/P /UPDATE` 재설치는 WebView2 를 설치하지 않으므로
  여기서 막아야 한다). `--check-only` 는 앱을 띄우지 않으므로 확인하지 않는다.
- `ACC_LAUNCHER_SKIP_WEBVIEW2=1` 이면 건너뛴다(테스트·수동 확인용, 로그에 한 줄 남긴다).
- 테스트(`tests/webview2.rs`): 가짜 probe·가짜 bootstrapper 실행기 + 실제 `supervise` + 가짜 앱으로 있음 → 실행, 없음 + 설치 성공 → 실행,
  없음 + 실패(파일 없음·여전히 없음·실행 불가) → 메시지, 실행 안 함, `launch-state.json` 그대로; `pv` 문자열 해석과 레지스트리 순서는 단위 테스트.
  **Windows 에서 확인할 것**: 실제 레지스트리 읽기, 관리자 아닌 계정에서 bootstrapper 의 per-user 설치(HKCU), 오프라인 PC 에서의 메시지.

4f 가 하는 일(`selftest.rs`, `swap.rs`):

- **`--self-test`**: 네트워크·앱 실행·로그 파일 없이 런처 자신의 불변 조건만 확인하고 한 줄을 stdout 에 찍는다
  (`acc-launcher self-test ok: …` / `acc-launcher self-test FAILED: …`). 확인 항목: 빌드 버전(`APP_VERSION`)이 semver 인지,
  컴파일된 공개키(`COMPILED_PUBKEYS`)가 파싱되는지, 채널 `stable`·`canary` 기본 엔드포인트가 비어 있지 않고 `check_url` 을
  통과하는지, 데이터 폴더를 찾을 수 있고 쓸 수 있는지(없으면 만들고, `.self-test-<pid>` 를 썼다가 지운다), Windows 에서
  `KILL_ON_JOB_CLOSE` job object 를 만들 수 있는지. 성공 0, 실패 78.
- **`--version`**: `acc-launcher <APP_VERSION>` 을 찍고 0. 릴리즈 빌드는 GUI subsystem 이라 콘솔에서는 리디렉션해야 보인다
  (`acc-launcher.exe --version | more`).
- **보호된 교체**: Phase 5 의 `NSIS_HOOK_PREINSTALL` 이 실행 중인 `acc-launcher.exe` 를 `acc-launcher.exe.old` 로 바꾸고 새 파일을
  복사한다. 설치를 실행한 (예전) 런처는 `.old` 경로로 계속 돌고 있다. 설치 파일이 0 으로 끝나면(staged 설치·75 핸드오프·
  `--check-only`·복구 모두 `install_verified` 하나를 지나므로 전부 해당) 설치 폴더에 `.old` 가 있을 때만
  `<설치 폴더>/acc-launcher.exe --self-test` 를 30 초(`SELF_TEST_TIMEOUT`) 제한으로 실행한다.
  - 0 → 새 파일을 둔다. `launcher-state.json` 의 `old_launcher_since` 에 시각을 적고 `update-history.json` 에 `ok` 를 남긴다.
  - 0 이 아님 / 시간 초과(죽인다) / 파일 없음 / 실행 불가 → 새 파일을 `acc-launcher.exe.bad`(이전 `.bad` 는 덮음)로, `.old` 를
    `acc-launcher.exe` 로 되돌리고 `update-history.json` 에 `error`(이유 포함)를 남긴다. 앱 설치 자체의 결과는 그대로다.
  - 설치 폴더는 실행 중인 런처의 폴더(`current_exe()` 의 부모)이고 파일 이름은 고정이다(Windows 는 이름을 바꾼 실행 중
    이미지의 경로를 믿을 수 없어서 폴더만 쓴다).
- **`.old` 정리**(런처 시작 때마다, `--check-only` 포함): `.old` 가 있고, 지금 런처가 `.old` 로 돌고 있지 않고, 자기 self-test 가
  통과하고, `launch-state.json` 이 `old_launcher_since` 이후에 시작한 healthy 실행을 보여 주면 지운다. 기록 없는 `.old`(런처가
  지켜보지 않은 설치, 예: 앱 자신의 업데이터)는 그때부터 기다린다. 삭제 실패(Windows 의 실행 중 이미지 등)는 로그만 남기고 다음
  시작 때 다시 한다. `.old` 가 없는데 기록이 남아 있으면 기록을 지운다.
- 테스트(`tests/self_test.rs`, `tests/swap.rs`): 실제 바이너리의 `--self-test`(정상 → 0, 앱 실행 안 함·남는 파일 없음; 쓸 수 없는
  데이터 폴더 → 78)와 `--version`; 임시 설치 폴더에서 가짜 앱을 "새 런처" 로 — 0 → 유지, 1·없음·멈춤(300 ms 제한) → `.old` 복구와
  `.bad`; 실제 `acc-launcher` 를 새 런처로 → 유지; 서명된 TEST-ONLY 설치 + `.old` 로 바꾸는 가짜 NSIS → 설치 후 교체 검사,
  실패한 설치는 검사 안 함; 정리는 healthy 이후에만, 실패 시 다음 시작에 재시도. 불변 조건별 실패는 `selftest.rs` 단위 테스트.
- 이 호스트의 Windows 확인: `/tmp` 복사본(`http` feature 를 빼고 `HttpFetcher` 를 빈 구현으로)에서
  `cargo clippy -p acc-launcher --target x86_64-pc-windows-msvc --lib --bins -- -D warnings`(테스트는 ring 때문에 제외).
  **Windows 에서 확인할 것**: 실행 중 exe 이름 바꾸기 후 self-test·복구, `.old` 삭제가 실패했다가 다음 시작에 지워지는지.

설치 파일에 넣기(5a, `tauri.windows.conf.json`, `scripts/build-launcher.mjs`):

- **sidecar**: `bundle.externalBin = ["binaries/acc-launcher"]`. Tauri 는 `binaries/acc-launcher-<target-triple>.exe` 를 찾아
  triple 을 뗀 이름(`acc-launcher.exe`)으로 앱 exe 옆에 설치한다(NSIS `File /oname=`, 제거 때 삭제도 Tauri 가 한다).
  tauri-build 가 **앱 crate 를 컴파일할 때** 이 파일을 `target/<profile>/` 로 복사하고 없으면 빌드가 실패하므로, 이 항목은
  Windows 대상에서만 Tauri 가 병합하는 `tauri.windows.conf.json` 에만 있다. Linux 에서의 앱 crate 빌드·테스트는 영향이 없다.
- **빌드**: 같은 파일의 `build.beforeBuildCommand` 가 `pnpm build && pnpm build:launcher` 라서 Windows 의 모든 `pnpm tauri build`
  (release.yml·windows-build.yml·수동)가 `cargo build --release -p acc-launcher` 를 다시 하고 결과를 `binaries/` 로 복사한다.
  `pnpm tauri build` 의 자식 프로세스라 **같은 env(`ACC_VERSION`)** 를 본다. 대상은 Tauri CLI 의 `TAURI_ENV_TARGET_TRIPLE`
  (없으면 호스트)이고 `binaries/` 는 git 에 넣지 않는다. 두 워크플로는 빌드 후 그 파일의 `--version` 이 `tauri.conf.json`
  버전(release 는 태그의 `ACC_VERSION`)과 같은지 확인한다. `--config` override 에 `build` 를 넣으면 이 단계가 빠지므로 넣지 않는다.
- **`acc-elevate.exe`**(crate `acc-winperm`, 설정 › 바탕화면의 방화벽·Wi‑Fi UAC 도우미): 같은 방식의 두 번째 sidecar 다.
  같은 스크립트가 함께 빌드하고 두 워크플로가 `--version` 실행을 확인한다.
- **Windows 개발**: `tauri dev`·앱 crate 의 `cargo build/test/clippy` 전에 `app/` 에서 `pnpm build:launcher` 를 한 번 실행한다
  (`beforeDevCommand` 는 그대로 `pnpm dev`). 런처 소스를 고친 뒤 dev 빌드에 반영하려면 다시 실행한다.
- **WebView2**: `bundle.windows.webviewInstallMode = { "type": "embedBootstrapper", "silent": true }`(설치 파일 약 +1.8 MB,
  설치 때 인터넷은 여전히 필요하지만 bootstrapper 를 받으러 가지 않는다). tauri-cli 2.12 NSIS 템플릿은 이 파일을
  `$TEMP\MicrosoftEdgeWebview2Setup.exe` 로만 풀어 실행하고(그것도 `/UPDATE` 이면 건너뜀) `$INSTDIR` 에 남기지 않는다.
  그래서 4e 가 찾는 런처 옆 `MicrosoftEdgeWebview2Setup.exe` 는 **5b 의 `NSIS_HOOK_POSTINSTALL`** 이
  `!if "${INSTALLWEBVIEW2MODE}" == "embedBootstrapper"` 안에서 `File "/oname=$INSTDIR\MicrosoftEdgeWebview2Setup.exe"
  "${WEBVIEW2BOOTSTRAPPERPATH}"` 로 복사한다(Tauri 가 받은 같은 파일, `/UPDATE` 때도 실행되는 Install 섹션). Tauri 의 제거는
  이 파일을 모르므로 5b 의 `NSIS_HOOK_PREUNINSTALL` 이 지운다. `bundle.resources` 로 따로 싣는 방법은 빌드 때 bootstrapper 를
  한 번 더 받아야 해서 택하지 않았다. MSI 도 같은 sidecar·WebView2 설정으로 만들어지지만 런처 쪽 작업은 NSIS 기준이다.

NSIS 훅(5b, `app/src-tauri/windows/hooks.nsh`, `tauri.windows.conf.json` 의 `bundle.windows.nsis.installerHooks`). 매크로
이름·바로가기 경로·변수는 tauri-cli 2.12 의 `installer.nsi` 템플릿에서 확인했다. MSI 에는 훅이 없다(바로가기가 앱을 가리킨다):

- **`NSIS_HOOK_PREINSTALL`**(파일 복사 전): 남은 `acc-launcher.exe.old` 를 지우고(실패 무시) `acc-launcher.exe` 가 있으면
  `.old` 로 이름을 바꾼다. 실행 중인 exe 는 덮어쓸 수 없지만 이름은 바꿀 수 있다. 런처는 **종료하지 않는다** — 설치를 띄우고
  기다리는 쪽이 런처일 수 있다. Tauri 의 `CheckIfAppIsRunning` 은 Restart Manager 로 `${MAINBINARYNAME}.exe` 를 쓰는
  프로세스(앱)만 종료하므로 런처는 살아남는다. 사람이 설치 파일을 돌려 앱이 종료되면, healthy 였던 앱은 실패로 세지 않으므로
  런처는 다시 띄우지 않고 끝난다(4b). 이후 `.old` 는 4f(`swap.rs`)가 self-test 뒤 지우거나 되돌린다. `.old` 를 지울 수 없고
  (`.old` 에서 런처가 실행 중) `acc-launcher.exe` 도 실행 중이면 덮어쓰기가 실패한다 — 런처 두 개가 서로 다른 파일로 떠 있는
  드문 경우라 따로 처리하지 않았다.
- **`NSIS_HOOK_POSTINSTALL`**(파일·레지스트리·Tauri 바로가기 다음, `/UPDATE` 때도 실행):
  - `MicrosoftEdgeWebview2Setup.exe` 를 설치 폴더에 복사(위 WebView2 항목).
  - 바로가기: Tauri 가 만드는 세 경로(`$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk`, `$SMPROGRAMS\${PRODUCTNAME}.lnk`,
    `$DESKTOP\${PRODUCTNAME}.lnk`) 중 **앱 exe 를 가리키는 것만** 대상을 `acc-launcher.exe` 로 바꾸고 아이콘은 앱 exe 로
    지정한다(런처에는 아이콘이 없다). 새로 만들지 않고 고치므로 AppUserModelID·고정(pin)이 남고, 사용자가 만들지 않기로 한
    바로가기는 생기지 않으며, 이미 런처를 가리키면 아무것도 하지 않는다(반복해도 같음). `/UPDATE` 에서 Tauri 는 바로가기를
    건드리지 않으므로, 1.1.19 처럼 앱을 가리키던 바로가기도 첫 업데이트 때 런처로 바뀐다. 대화형 설치의 완료 페이지
    "바탕화면 바로가기" 상자는 이 훅 **뒤에** 앱을 가리키는 바로가기를 만들므로 `.onGUIEnd`(설치 창이 닫힐 때)에서 한 번 더 고친다.
  - 그보다 먼저, rc 빌드가 옛 이름으로 만든 `$SMPROGRAMS\Animatronics Control Center.lnk`·`$DESKTOP\…` 를 새 이름으로
    옮긴다(아래 "제품 이름 변경(…2)과 설치 식별자 고정").
  - 예약 작업: `schtasks /Create /SC HOURLY /MO 4 /TN "ACC Update Check" /TR "\"$INSTDIR\acc-launcher.exe\" --check-only" /F`
    (`nsExec`, 창 없음). `currentUser` 설치라 관리자 권한 없이 사용자 작업으로 만들어지고, `/F` 라 재설치·업데이트 때 덮어쓴다.
    결과 코드는 설치 로그(DetailPrint)에만 남기고 실패해도 설치는 계속한다.
- **`NSIS_HOOK_PREUNINSTALL`**: `taskkill /IM acc-launcher.exe /F`(job object 라 앱도 함께 종료, 종료됐으면 파일이 풀리도록 1 초
  대기), `schtasks /Delete /TN "ACC Update Check" /F`. 둘 다 결과 무시, 그리고 업데이트용 제거(`/UPDATE`)일 때는 하지 않는다
  (런처가 그 설치를 기다리는 중일 수 있고, 이어지는 설치가 작업을 다시 만든다). 이어서 `.old`·`.bad`·bootstrapper 삭제.
- **`NSIS_HOOK_POSTUNINSTALL`**: Tauri 의 제거는 앱 exe 를 가리키는 바로가기만 지우므로, 같은 세 경로에서 런처를 가리키는
  바로가기를 고정 해제 후 지운다(`/UPDATE` 가 아닐 때만, Tauri 와 같은 조건). 옛 이름(`${ACC_OLD_PRODUCTNAME}.lnk`)의 시작
  메뉴·바탕화면 런처 바로가기도 같은 방식으로 지운다(안전망).
- **설치 후 실행 → 런처**(커스텀 템플릿 `app/src-tauri/windows/installer.nsi`, `tauri.windows.conf.json` 의
  `bundle.windows.nsis.template`): 완료 페이지의 "실행"(`RunMainBinary`)과 passive/silent 의 `/R`(`.onInstSuccess`)은 Tauri
  템플릿에서 `${MAINBINARYNAME}.exe` 를 직접 실행한다. NSIS 는 같은 이름의 함수를 다시 정의할 수 없어 훅으로는 바꿀 수 없으므로
  tauri-cli **2.12.0** 의 `installer.nsi` 를 그대로 복사하고 두 줄만 `nsis_tauri_utils::RunAsUser "$INSTDIR\acc-launcher.exe"`
  로 바꿨다(인자는 그대로: 완료 페이지는 `""`, `/R` 은 `/ARGS` 의 `$R0`). 사용자 권한 실행(`RunAsUser`)도 그대로다. 런처는
  `--launcher-*`·`--check-only`·`--self-test`·`--version` 이 아닌 인자를 순서대로 앱에 넘기므로(`args::partition`) 앱은 전과
  같은 인자를 받는다. 두 번째 변경은 설치 식별자 고정이다: `!define ACCINSTALLKEY "Animatronics Control Center"`(바로 위에
  `; ACC:` 설명) 한 줄을 넣고, `UNINSTKEY`·`MANUPRODUCTKEY`·`PLACEHOLDER_INSTALL_DIR`·`MULTIUSER_INSTALLMODE_INSTDIR`·기본
  `$INSTDIR` 5줄(`$PROGRAMFILES64` 2, `$PROGRAMFILES` 2, `$LOCALAPPDATA` 1)의 `${PRODUCTNAME}` 을 `${ACCINSTALLKEY}` 로 바꿨다
  (모두 9곳, 아래 "제품 이름 변경"). 바뀐 줄의 설명과 맨 위 출처 설명은 모두 `; ACC:` 주석으로 표시했다. `.onGUIEnd`·훅 `!include` 등 나머지는
  upstream 과 같다. 대상 앱 exe 의 Restart Manager 종료(`CheckIfAppIsRunning`), 파일 연결·URL 프로토콜, 레지스트리의
  `MainBinaryName` 은 바꾸지 않았다.
  - 설치 경로별로 확인한 결과 — **두 번 뜨는 경우는 없다**:
    - 런처가 설치(앱의 75 핸드오프, 시작 시 staged 설치, `--check-only` 직접 설치, 4d 복구 재설치): 모두 `NsisInstaller`
      (`NSIS_ARGS = ["/P", "/UPDATE"]`, `/R` 없음)이고 런처가 설치를 기다린 뒤 앱을 직접 다시 띄운다. 템플릿의 `/R` 분기는
      타지 않는다.
    - 앱이 직접 설치(`install_route` 가 `Direct`: 런처 없이 뜬 앱, 잠금 없는 두 번째 런처·핸드오프 상한을 다 쓴 실행 밑의 앱):
      tauri-plugin-updater 2.13.1 이 `installMode: "passive"` 에 대해 `/P /UPDATE /R /ARGS <앱 인자>` 로 설치 파일을
      `ShellExecute` 하고 바로 `process::exit(0)` 한다. 앱을 띄운 런처가 있었다면 그 런처는 종료 코드 0 을 정상 종료로 보고
      다시 띄우지 않고 끝난다(`classify` → `Normal`). 그래서 설치 뒤에 앱을 띄우는 것은 `/R` 하나뿐이고, 이제는 런처를 띄워
      앱이 **처음부터 감시**된다(전에는 런처 없이 돌다가 다음 바로가기 실행부터 감시). 그 런처가 시작할 때 `swap::cleanup_old`
      가 `.old` 정리·self-test 도 한다.
    - 사람이 설치 파일을 대화형으로 실행: 완료 페이지 "실행" 상자가 런처를 띄운다. 실행 중이던 앱은 `CheckIfAppIsRunning`
      이 닫고, 그 앱의 런처는 다시 띄우지 않고 끝나므로(위 PREINSTALL 항목) 보통 하나만 뜬다. 다만 옛 런처가 아직 살아 있는
      동안이면 새 런처는 잠금 없이(`another launcher holds the supervisor lock`) 앱을 띄운다 — 전에 앱이 직접 뜨던 것과 같은
      개수다(앱에 single-instance 처리는 없다).
  - **Tauri CLI 를 올릴 때 다시 맞추기**: `crates/acc-launcher/tests/nsis_template.rs` 가 (1) 설정 연결, (2) 두 실행 줄과
    `/ARGS`, 훅 `!include`·`NSIS_HOOK_*` 삽입, 앱 exe 를 직접 실행하는 줄이 없음, (3) `; ACC:` 줄과
    `!define ACCINSTALLKEY` 줄을 지우고 런처 경로를 `${MAINBINARYNAME}.exe` 로, `${ACCINSTALLKEY}` 를 `${PRODUCTNAME}` 으로
    되돌리면 upstream 2.12.0 템플릿의 SHA-256 과 같음, (4) `app/pnpm-lock.yaml` 의 `@tauri-apps/cli` 가 2.12.0 인지,
    (5) 설치 식별자 9곳·표시용 `${PRODUCTNAME}`(DisplayName·Name·바로가기)과 `hooks.nsh` 의 옛 이름 바로가기 이전을 검사한다. CLI 를 올리면 (4) 가 실패한다. 그때: 새 버전의 tauri 저장소
    `crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` 를 받아(태그 `tauri-cli-v<버전>`) 그대로 덮어쓰고, 맨 위
    `; ACC:` 출처 설명, 두 `RunAsUser` 줄 교체, `ACCINSTALLKEY` 정의와 9곳 교체를 다시 적용한 뒤(upstream 에
    `${PRODUCTNAME}` 으로 설치 경로·레지스트리 키를 만드는 줄이 새로 생겼으면 그것도 `${ACCINSTALLKEY}` 로), 테스트의 `UPSTREAM_CLI` 와 `UPSTREAM_SHA256`
    (받은 원본 파일, LF 기준 `sha256sum`)을 고친다. upstream 이 `RunMainBinary`·`.onInstSuccess`·훅 매크로 이름을 바꿨으면
    `hooks.nsh` 와 이 항목도 같이 본다.
- 확인: NSIS 는 이 호스트에서 컴파일되지 않는다. `release-config.test.ts` 가 훅 파일의 매크로·명령·경로와 설정 연결을,
  `nsis_template.rs` 가 커스텀 템플릿을 검사하고, 실제 컴파일은 Windows CI 의 `pnpm tauri build --bundles nsis,msi`
  (windows-build.yml)가 처음이다.
  **Windows 에서 확인할 것**: 새 설치·`/P /UPDATE`·1.1.19 에서 업데이트 후 바로가기 대상·아이콘, 완료 페이지 바탕화면 상자,
  `schtasks /Query /TN "ACC Update Check"`, 실행 중 런처가 설치를 띄운 경우 `.old` 이름 바꾸기, 제거 후 작업·바로가기·`.old` 가 없는지.
  완료 페이지 "실행" 상자와 `setup.exe /P /R /ARGS --foo` 뒤에 `acc-launcher.exe` 가 사용자(비관리자) 권한으로 뜨고 그 자식으로
  앱이 뜨는지(작업 관리자 / `launcher.log`, `--foo` 가 앱에 전달), 런처 밑 "지금 설치"(75) 와 런처 없이 뜬 앱의 직접 설치 뒤
  앱·런처가 각각 하나씩만 떠 있는지.

앱 쪽 핸드오프·heartbeat(5d, `src/updater.rs`, `src/launch.rs`, 판단은 `acc_update::handoff`):

- **런처 밑인지**: `handoff::install_route` 는 `ACC_LAUNCHED_BY=acc-launcher`(`LAUNCHED_BY_ENV`) **이고** `launcher.lock` 이 잡혀
  있을 때만 `Handoff` 다(잠금은 열어서 `try_lock` 이 막히는지만 본다. 비어 있으면 잡았다가 바로 놓고, 파일이 없으면 만들지 않는다).
  런처는 이 변수를 **75 를 설치해 줄 때만** 넣는다 — 잠금을 잡았고 핸드오프 상한(`MAX_INSTALL_HANDOFFS`)이 남았을 때.
  아니면 상속된 값도 지운다. 그래서 잠금 없는 두 번째 런처나 상한을 다 쓴 실행에서는 앱이 직접 설치한다.
- **Handoff 일 때 설치**: `Update::download`(plugin 이 manifest 서명을 확인한 바이트) → `handoff::stage_verified`(컴파일된 키
  `COMPILED_PUBKEYS` 로 다시 확인 — 런처가 믿는 키라서 런처가 거부할 파일은 stage 하지 않는다 — 후 `stage`, `.sig` 에는
  manifest 의 `signature` 문자열 그대로, `rollback` 은 정책 값) → 데이터 snapshot(지금과 같음, 그래서 런처는 snapshot 을 다시
  만들지 않는다) → 전송·릴레이가 끝나기를 기다림(지금과 같음) → `AppHandle::exit(75)`. 정상 종료 경로라 `ExitRequested` 가
  서비스를 멈추고 `RunEvent::Exit` 가 `clean_exit` 를 남긴다. Windows 에서 tao 의 `run` 은 이 코드로 `process::exit` 한다
  (tauri 2.12.1 / tauri-runtime-wry 2.12.1 / tao 0.37.1 소스로 확인). 앱은 설치 파일을 실행하지 않는다.
  stage 가 실패하면 오류를 보여 주고 끝내지 않는다.
- **Direct 일 때**(런처 없이 뜬 앱, dev 실행): Phase 2 그대로 plugin 이 설치 파일을 `/R` 로 실행한다. 설치가 끝나면 `/R` 은
  커스텀 템플릿에 따라 앱이 아니라 런처를 띄운다(위 "설치 후 실행 → 런처").
- **heartbeat**: `app_frontend_ready` 첫 호출 때 tokio interval(30 s, 첫 tick 즉시)이 시작되고, 매번 `run_on_main_thread` 로
  메인(event loop) 스레드에서 파일을 쓴다(`launch_state::touch_heartbeat`, 내용은 시각, 실패 무시). 그래서 메인 스레드가
  멈추면 heartbeat 도 멈춘다. WebView 의 JS 만 멈춘 경우는 잡지 못한다 — 프런트엔드 타이머로 하면 최소화된 창에서 브라우저가
  타이머를 늦춰 멀쩡한 앱이 죽을 수 있어서 택하지 않았다. safe mode 의 복구 화면은 `app_frontend_ready` 를 부르지 않으므로
  heartbeat 가 없고 감시도 꺼진다. 런처의 `HEARTBEAT_STALL`(5 분)은 이제 `acc_update::launch_state` 에 앱의 간격(30 s)과 함께
  있다(10 번 놓침).
- **절전 후**: 이 작업으로 감시가 실제로 켜지므로, 런처가 두 번 보는 사이가 60 s(`SUSPEND_GAP`)를 넘으면(PC 절전) 그때를 새
  beat 로 본다. 깨어난 직후 멀쩡한 앱을 죽이지 않고, 그 뒤 5 분 동안 beat 가 없을 때만 죽인다.
- UI 문구 "설치 중…"·"다시 시작 보류 중"은 그대로 맞다(앱이 닫히고 런처가 설치한 뒤 다시 띄운다).
- 남은 경합: 앱이 stage 하는 동안 예약 작업 `--check-only` 도 같은 버전을 stage 할 수 있다(둘 다 잠금이 잡힌 상태에서 stage 만
  한다). marker·`.sig` 는 원자적으로 쓰고 런처는 실행 전에 다시 검증하므로 최악의 경우 설치를 거부하고 기록할 뿐이다.
- 테스트: `handoff` 단위 테스트(`install_route` — 변수·잠금 조합, 비어 있는 잠금은 놓아 줌; `stage_verified` — 다른 키·변조·
  서명 버전 불일치·서명 아님은 아무것도 쓰지 않음, 통과하면 `verify` 가 받아들임), `launch_state`(touch, 10 × 간격), watchdog
  (절전 간격), 그리고 `tests/handoff.rs` 에서 실제 런처 → 가짜 앱이 `install_route` 를 직접 불러 본 결과(잠금 있음 → `handoff`,
  상한 다 쓴 실행 → `direct`, 잠금 없는 런처 → `direct`). 앱 crate 는 여기서 컴파일되지 않으므로 Windows CI 가 첫 컴파일이다.
  **Windows 에서 확인할 것**: 앱의 "지금 설치" → 종료 코드 75 → 런처 설치 → 새 버전 실행, `launcher.log`·`update-history.json`,
  최소화·절전 후에도 앱이 죽지 않는지.

### 제품 이름 변경(…2)과 설치 식별자 고정

매장 PC 에는 옛 WinUI3 MSIX 앱(Identity `AnimatronicsControlCenter`, 표시 이름 "Animatronics Control Center", 게시자
"Development")도 깔려 있어, 같은 표시 이름이면 설치된 앱·시작 메뉴에 똑같은 항목이 두 개 보인다. 그래서 새 ACC 의 표시
이름을 **"Animatronics Control Center 2"** 로 바꿨다(`tauri.conf.json` `productName`·창 제목, 제목 표시줄 `App_Title`
ko/en/zh, `index.html` `<title>`, 런처 알림 캡션 `PRODUCT_NAME`).

- **왜 그냥 바꾸면 안 되나**: Tauri 템플릿은 Uninstall 키, `HKCU\Software\Development\<productName>`(설치 폴더 기억),
  기본 설치 폴더를 모두 `${PRODUCTNAME}` 으로 만든다. 런처는 업데이트를 `/P /UPDATE` 로 `/D` 없이 실행하므로 설치 폴더는
  그 레지스트리 값에서만 온다. 이름만 바꾸면 업데이트가 `%LOCALAPPDATA%\Animatronics Control Center 2` 에 두 번째 사본과 두 번째
  제거 항목을 만들고, 옛 폴더의 런처는 옛 앱을 다시 띄우며, Run 값·예약 작업도 옛 폴더를 가리킨다.
- **고정한 것(설치 식별자)**: `installer.nsi` 의 `ACCINSTALLKEY = "Animatronics Control Center"`(rc 빌드의 productName) —
  Uninstall 키 이름, `HKCU\Software\Development\Animatronics Control Center`, 기본 설치 폴더
  `%LOCALAPPDATA%\Animatronics Control Center`(perMachine·both 모드 경로도). 그 밖에 그대로인 것: `identifier`(데이터 폴더
  `%LOCALAPPDATA%\com.animatronics.controlcenter`, 로그), `mainBinaryName`(`animatronics-control-center.exe`), Run 값
  `AnimatronicsControlCenter`, 예약 작업 `ACC Update Check`, AppUserModelID, 업데이트 엔드포인트, 런처의
  `LEGACY_APP_EXE_NAME`(`Animatronics Control Center.exe`, 이름 변경과 무관한 옛 exe 이름). 런처·앱·acc-core 는 경로를
  제품 이름으로 만들지 않는다(자기 exe 폴더만 쓴다).
- **바뀐 것(표시)**: 템플릿이 `${PRODUCTNAME}` 으로 쓰는 표시 문자열 — 제거 항목 `DisplayName`(설치된 앱 목록), 설치 창
  `Name`, 설치 파일 버전 정보, `CheckIfAppIsRunning` 안내, 새로 만드는 바로가기 이름(`Animatronics Control Center 2.lnk`),
  설치 파일 이름(`Animatronics Control Center 2_<버전>_x64-setup.exe`; release.yml 은 `*_<버전>_x64-setup.exe` 로 찾아
  `ACC_<버전>_x64-setup.exe` 로 올리므로 영향 없음). 결과: 새 설치와 rc 에서의 업데이트가 같은 폴더·같은 제거 항목을 쓰고,
  목록에는 새 이름 하나만 보인다.
- **바로가기 이전**(`hooks.nsh` `NSIS_HOOK_POSTINSTALL`, `AccRetargetShortcuts` 앞): `/UPDATE` 는 바로가기를 만들지 않아
  rc 가 만든 `$SMPROGRAMS\Animatronics Control Center.lnk`·`$DESKTOP\Animatronics Control Center.lnk` 가 남는다. 이 둘이
  **이 설치의** `acc-launcher.exe` 나 앱 exe 를 가리킬 때만, 새 이름이 없으면 이름을 바꾸고(아이콘·AppUserModelID 유지) 새 이름이
  이미 있으면 고정 해제 후 지운다. 다른 곳을 가리키는 같은 이름(사용자가 만든 것, 옛 WinUI 앱)은 건드리지 않는다. 시작 메뉴
  폴더는 만들지 않는다. 진짜 제거(`NSIS_HOOK_POSTUNINSTALL`)는 옛 이름의 런처 바로가기도 지운다.
- **MSI**(배포하지 않음, `targets` 에만 있음): 기본 WiX upgradeCode 는 `<productName>.exe.app.x64` 의 UUID v5(DNS
  namespace)다. tauri-cli 2.12.0 `tauri inspect wix-upgrade-code` 와 직접 계산이 모두 옛 이름에서
  `0a2764e0-f881-5976-9122-888b96c04352` 를 내므로 `bundle.windows.wix.upgradeCode` 에 그 값을 고정했다(새 이름이면
  `e14bff2b-…` 로 바뀌어 MSI 가 별개 앱이 된다). MSI 의 설치 폴더(`ProgramFiles\<productName>`)는 고정하지 않았다.
- **위험·주의**:
  - `ACCINSTALLKEY` 는 **다시는 바꾸면 안 된다**. 바꾸면 위의 "두 번째 사본" 문제가 그대로 생긴다(`nsis_template.rs` 가 값을 검사).
    설치 폴더 이름이 표시 이름과 다른 것은 의도다.
  - 작업 관리자의 프로세스 이름은 exe 의 FileDescription 이다. Tauri 가 앱 exe 의 버전 정보에 productName 을 넣는지는 이
    호스트에서 확인하지 못했다(tauri-build 소스 없음) — 바뀌면 작업 관리자에 "… 2" 로, 아니면 그대로 보인다. exe 파일 이름은 같다.
  - 작업 표시줄에 고정한 아이콘은 대상 exe 기준이라 그대로 동작하지만 이름은 고정할 때의 이름으로 남을 수 있다. Windows 10
    시작 메뉴 타일처럼 .lnk 경로를 기억하는 고정은 이름을 바꾼 뒤 풀릴 수 있다.
  - 옛 WinUI3 앱과 이름은 갈라졌지만 둘 다 남는다(설정 가져오기는 별도 항목).
  - **Windows 에서 확인할 것**: rc(옛 이름) 설치 → 새 빌드 `/P /UPDATE` 뒤 `%LOCALAPPDATA%\Animatronics Control Center` 하나만
    있고 "… 2" 폴더가 없는지, 설치된 앱에 "Animatronics Control Center 2" 한 줄, Uninstall 키 이름은 옛 이름, 시작 메뉴·바탕화면
    바로가기가 새 이름으로 런처를 가리키는지, Run 값·예약 작업 경로 유지, 새 설치·제거 뒤 남는 바로가기·키가 없는지.

### 시작프로그램 등록 (Windows 로그인 시 자동 실행)

설정 › 앱 탭의 "Windows 시작 시 자동 실행" 스위치. 규칙은 `acc-core` `src/startup.rs`, 명령은 앱 `src/commands/startup.rs`.

- **위치**: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, 값 이름 `AnimatronicsControlCenter`(고정 — 다시 써도 항목이
  늘지 않는다). 현재 사용자만, 관리자 권한 없음(NSIS `installMode` currentUser 와 같다).
- **값**: 따옴표로 감싼 절대 경로 하나, 인자 없음 — 예: `"C:\Users\<user>\AppData\Local\Animatronics Control Center\acc-launcher.exe"`.
  앱 exe 옆에 `acc-launcher.exe` 가 있으면 **런처**(바로 가기와 같은 진입점이라 복구·자가 진단·업데이트 교체를 거친다), 없으면
  앱 exe. 자동 실행이어도 평소 창으로 열린다. 런처는 설치 중 `.old` 로 잠깐 바뀌었다가 같은 경로로 돌아오므로 경로는 업데이트
  뒤에도 같다. `tauri-plugin-autostart` 는 앱 exe(`current_exe`)를 등록해 런처를 건너뛰므로 쓰지 않는다.
- **기본값과 사용자 선택**: `app-settings.json` 의 `launchAtStartup`(없음 = 아직 정하지 않음). 정하지 않았으면 첫 실행에서 켜고,
  레지스트리 쓰기가 성공한 뒤에만 `true` 를 저장한다(실패하면 다음 실행에 다시 시도). 사용자가 끄면 `false` 를 저장하고 다시는
  스스로 켜지 않는다. 스위치는 레지스트리를 먼저 바꾸고 설정을 저장하며, 저장이 실패하면 레지스트리를 원래대로 되돌린다.
  `app-settings.json` 이 손상되어 기본값으로 초기화되면 선택도 "정하지 않음"으로 돌아가 다시 켜진다.
- **자가 복구**: 릴리스 빌드는 실행할 때마다(안전 모드 제외, 백그라운드 스레드) 한 번 맞춘다 — 켜져 있는데 값이 다른 경로를
  가리키면(설치 폴더 이동 등) 지금 경로로 다시 쓰고, 꺼져 있는데 값이 남아 있으면 지운다. `tauri dev`(debug)는 맞추지 않는다.
- **작업 관리자**: 시작 앱에서 "사용 안 함"을 하면 Run 값은 남고 `...\Explorer\StartupApproved\Run` 에 꺼짐 표시만 생긴다.
  스위치 아래에 그 안내가 나오고, 사용자가 스위치를 켜면 그 표시를 지운다. 실행 시 자가 복구는 그 표시를 건드리지 않는다.
- **제거**: `hooks.nsh` 의 `NSIS_HOOK_POSTUNINSTALL` 이 `$UpdateMode <> 1` 일 때만(진짜 제거) Run 값을 지운다. 업데이트 중
  제거 단계에서는 남겨 둔다.
- **Windows 에서 확인할 것**: 첫 설치 후 Run 값·로그인 시 런처 실행, 끄기 → 재시작해도 꺼진 채, 작업 관리자 "사용 안 함" 안내,
  제거 후 값 삭제, 업데이트 후 값 유지. (Linux 에서는 `cfg(windows)` 레지스트리 코드가 컴파일되지 않았다.)

### 런처 CLI 정리

| 인자 | 하는 일 |
| --- | --- |
| (없음) / 앱 인자 | WebView2 확인 → staged 설치 → 앱 실행·감시(4a–4e). `--launcher-*` 외 인자는 앱에 그대로 |
| `--check-only` | 업데이트 확인·다운로드·stage. 강제 업데이트이고 감시 중인 런처가 없을 때만 바로 설치. 앱 실행 안 함 |
| `--self-test` | 불변 조건 확인, 한 줄 출력. 앱·네트워크·로그 없음 |
| `--version` | `acc-launcher <버전>` 출력 |
| `--launcher-*` | 런처 몫(앱에 넘기지 않음). 지금은 알려진 것이 없어 로그에 "ignoring" 으로 남는다 |

우선순위: `--version` > `--self-test` > `--check-only` > 일반 실행.

| 환경 변수 | 뜻 |
| --- | --- |
| `ACC_LAUNCHER_APP_EXE` | 앱 실행 파일 경로 덮어쓰기 |
| `ACC_LAUNCHER_DATA_DIR` | 데이터 폴더 덮어쓰기(기본 `%LOCALAPPDATA%\com.animatronics.controlcenter`) |
| `ACC_LAUNCHER_SKIP_WEBVIEW2=1` | WebView2 확인 건너뛰기 |
| `ACC_LAUNCHER_NO_UI=1` | 헤드리스(테스트·CI): 오류 알림을 메시지 박스 대신 stderr 와 `launcher.log` 에 `alert: …` 한 줄로. 메시지 박스는 누를 사람 없는 러너를 무한정 멈춘다 |
| `ACC_LAUNCHER_OFFLINE=1` | 업데이트 서버에 접속하지 않음(테스트·CI): 복구는 캐시된 설치 파일만, `--check-only` 는 코드 `70` |
| `ACC_SAFE_MODE` | 앱과 같은 safe mode 강제(자식에게 그대로 상속) |
| `ACC_LAUNCHED_BY=acc-launcher` | 런처 → 앱(5d): 75 로 끝내면 설치해 준다는 표시. 런처가 넣거나 지운다. 앱은 `launcher.lock` 도 확인 |
| `ACC_VERSION`(빌드 때) | 컴파일해 넣을 버전. 없으면 `tauri.conf.json` `version` |

| 종료 코드 | 뜻 |
| --- | --- |
| 앱의 코드 | 일반 실행은 마지막 앱 실행의 종료 코드로 끝난다 |
| `0` | `--check-only` 성공(업데이트 없음 포함), `--self-test` 통과, `--version` |
| `69` `EXIT_WEBVIEW2_MISSING` | WebView2 없음, 설치 실패. 앱 실행 안 함 |
| `70` `EXIT_LAUNCHER_FAILURE` | 앱을 실행할 수 없음, 런처 경로를 모름, `--check-only` 실패 |
| `75` `EXIT_INSTALL_UPDATE` | 앱 → 런처: "stage 해 두었으니 설치해 달라"(두 번째 런처·핸드오프 상한이면 그대로 전달) |
| `78` `EXIT_SELF_TEST_FAILED` | `--self-test` 실패 |

| 파일 | 위치 / 쓰는 쪽 |
| --- | --- |
| `logs/launcher.log`(+`.1`) | 데이터 폴더, 런처 |
| `launch-state.json`, `heartbeat` | 데이터 폴더, 앱(+런처가 빈칸 채움) |
| `launcher-state.json` | 데이터 폴더, 런처만: `recovery_attempts`, `old_launcher_since` 등 |
| `launcher.lock` | 데이터 폴더, 감시 중인 런처의 OS 잠금 |
| `updates/`(`pending-update.json`, `<버전>-setup.exe(.sig)`) | 데이터 폴더, stage·캐시 |
| `update-history.json`, `backups/` | 데이터 폴더, 앱·런처 |
| `acc-launcher.exe(.old/.bad)`, `MicrosoftEdgeWebview2Setup.exe` | 설치 폴더 |

### Phase 5 에서 해야 할 일(런처 쪽)

- ~~런처를 `externalBin` 으로 넣기 — 앱과 같은 빌드 단계(같은 `ACC_VERSION` env)에서 빌드.~~ 5a 에서 함(위).
- ~~`NSIS_HOOK_PREINSTALL` `.old` 이름 바꾸기, `NSIS_HOOK_PREUNINSTALL` 정리, bootstrapper 복사, 바로가기를
  `acc-launcher.exe` 로, 예약 작업 `--check-only`.~~ 5b 에서 함(위 "NSIS 훅"). 앱에는 자동 시작 항목이 없다.
- ~~앱 쪽: 업데이트를 직접 설치하지 말고 stage 후 75 로 끝내기(그래야 런처가 교체를 검사한다), heartbeat 쓰기.~~ 5d 에서 함(위).
- Windows 에서 손으로 확인: 실행 중 런처 교체 → self-test → 유지/복구, `.old` 정리, NSIS `/UPDATE` 다운그레이드(4d).

## 11. 이 호스트에서 검증하지 않은 것

- 실제 태그 실행(Windows 빌드, secret, deploy key push, acc-releases 워크플로) — 첫 rc 태그가 첫 실행이다.
  `fetch-channel.sh` 는 외부 네트워크가 필요해 로컬에서 돌리지 않았다.
- 로컬에서 확인한 것: `make-manifest.mjs` 전 명령(vitest), 진짜 `tauri signer sign` 출력 형식을
  acc-update 가 받는지(`tests/tauri_signer_fixture.rs`, TEST-ONLY 키), `sign-manifest.sh` 가 컴파일된
  키가 아닌 키를 거부하는지, `relay.sh` 가 로컬 bare 저장소(`ACC_RELEASES_REMOTE`, 테스트 전용)에 기본 브랜치 위 커밋 1개를
  push 하는지(`release-relay.test.ts`).
