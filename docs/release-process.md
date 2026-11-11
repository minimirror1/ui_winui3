# 릴리즈 / 배포 절차 (Tauri)

관련 문서: [architecture.md §8](./architecture.md) · [migration-plan.md Phase 12](./migration-plan.md) ·
[migration-status.md §9](./migration-status.md) · **[remote-update.md](./remote-update.md)** (태그 →
canary/stable 게시, promote, 롤백, kill switch, 키 보관 — 원격 업데이트 운영은 이쪽이 정본)

현행 WinUI 의 배포 절차 문서는 스크린샷 한 장(`배포 게시 하기.png`)이 전부였다. 이 문서가
그것을 대체한다.

| | 현행 (WinUI / MSIX) | 이후 (Tauri) |
|---|---|---|
| 패키징 | MSIX (`AppxBundle=Never`) | NSIS(권장) + MSI |
| 서명 | `PackageCertificateThumbprint` → MSIX 서명 | 동일 인증서 thumbprint → `signtool` Authenticode |
| 자동 업데이트 | 없음 | `tauri-plugin-updater` + minisign |
| 버전 출처 | `Package.appxmanifest` `Version=1.1.17.1` | `app/src-tauri/tauri.conf.json` `version` |
| 배포 | 폴더 퍼블리시 → 수동 사이드로드 | 설치 프로그램 + 정적 `latest.json` |

---

## 1. 버전 단일 출처

**정본은 `app/src-tauri/tauri.conf.json` 의 `version` 하나다.**

- `app/src-tauri/Cargo.toml` `version`, `app/package.json` `version` 은 같은 값을 따라간다.
  `app/package.json` ↔ `tauri.conf.json` 일치는 `src/test/release-config.test.ts` 가 강제한다.
- 런타임 표기는 `tauri::AppHandle::package_info().version` → `app_version` 커맨드 →
  `getAppVersion()` → 타이틀바 배지 / 릴리즈 노트 페이지. 즉 UI 에 보이는 버전은 번들 버전과
  같은 값에서 나온다(`@tauri-apps/api` 의 `getVersion()` 은 같은 값을 돌려주므로 추가로
  배선하지 않았다 — 기존 IPC 헬퍼를 유지한다).

### 1.1.17.1 → 1.1.17 매핑

MSIX 는 4자리(`major.minor.patch.revision`), Tauri/semver 는 3자리다. 네 번째 자리를
억지로 만들지 않고 **3자리 semver 로 승계**했다.

| | 값 |
|---|---|
| 레거시 MSIX `Package.appxmanifest` | `1.1.17.1` |
| Tauri `tauri.conf.json` / `Cargo.toml` / `package.json` | `1.1.17` |
| 릴리즈 노트 카탈로그(`src/data/release-notes.ts`) | `1.1.17.1` (표시용 `v1.1.17.1`) |

카탈로그는 제품 이력이라 4자리 표기를 **그대로 보존**한다. 둘을 잇는 것은
`release-notes.ts` 의 `versionsMatch()` — 공통 3자리 접두사로 비교한다.

> **주의:** semver 에는 네 번째 자리가 없으므로, 레거시에서 `1.1.17.1 → 1.1.17.2` 처럼
> revision 만 올리던 릴리즈는 Tauri 에서 **`1.1.18` 로 올려야 한다**. revision 자리를 쓰려고
> `1.1.17` 을 재사용하면 업데이터의 버전 비교("더 새로운 버전만 설치")가 동작하지 않는다.

---

## 2. 사전 준비 (한 번만)

### 2.1 코드 서명 인증서

> **현재 결정 (owner):** 사내 전용 앱이라 Authenticode(유료 인증서)는 쓰지 않는다. CI 태그 빌드는
> `certificateThumbprint` 를 `null` 로 덮어써서 signtool 을 부르지 않는다. SmartScreen / 백신 대응은
> [remote-update.md §9](./remote-update.md#9-smartscreen--백신-authenticode-없음). 아래는 인증서를 다시
> 쓰게 될 때를 위한 기록이다.

`tauri.conf.json` `bundle.windows.certificateThumbprint` 에 레거시와 동일한 thumbprint 가
들어 있다:

```
B0D36C34862565DF05AF6CE4C71430F702E36ADB
```

- 빌드 머신(Windows)의 **인증서 저장소**에 해당 인증서가 개인 키와 함께 설치되어 있어야
  한다 (`CurrentUser\My` 또는 `LocalMachine\My`). `signtool` 은 thumbprint 로 저장소를
  조회하므로 `.pfx` 파일 경로를 설정에 적을 필요가 없다.
- 확인: `certutil -store -user My B0D36C34862565DF05AF6CE4C71430F702E36ADB`
- **TODO (릴리즈 머신):** 이 저장소에 인증서를 넣는 작업은 아직 안 되어 있다. `.pfx` 는
  저장소(`.gitignore` 의 `*.pfx`)에 **절대 커밋하지 않는다** — §6 참고.
- `digestAlgorithm` 은 `sha256` 으로 고정했다(레거시
  `AppxPackageSigningTimestampDigestAlgorithm=SHA256` 승계). `timestampUrl` 은 지정하지
  않았으므로 Tauri 번들러의 기본 RFC3161 타임스탬프 서버를 쓴다. 사내에서 쓰는 TSA 가
  정해지면 `bundle.windows.timestampUrl` 에 적는다.

#### 자체 서명 인증서라면 (`AnimatronicsControlCenter.cer`)

`Publisher=CN=Development` 이므로 레거시 인증서는 자체 서명으로 보인다. MSIX 사이드로드는
인증서가 신뢰되지 않으면 **설치 자체가 거부**되었지만, **NSIS/MSI 는 그렇지 않다** — 서명이
신뢰되지 않아도 설치는 되고 SmartScreen 경고만 뜬다. 즉 `.cer` 배포는 필수에서 "경고 제거용
권장 절차"로 내려간다.

경고를 없애려면 대상 PC 에서 (관리자 권한):

```powershell
Import-Certificate -FilePath AnimatronicsControlCenter.cer `
  -CertStoreLocation Cert:\LocalMachine\TrustedPeople
```

(`legacy-winui/AnimatronicsControlCenter/AnimatronicsControlCenter/AnimatronicsControlCenter.cer`
에 그대로 있다.)

### 2.2 업데이터 서명 키 (minisign)

**코드 서명 인증서와 완전히 별개의 키다.** §5 참고.

```bash
cd app
pnpm tauri signer generate -w "$HOME/.tauri/acc-updater.key"
```

- `acc-updater.key` = **개인 키**. 암호를 걸고, 저장소 밖에 둔다. CI 는 secret 으로 받는다.
- `acc-updater.key.pub` = **공개 키**. 안전하게 공개 가능 — 이 파일 내용을
  `tauri.conf.json` `plugins.updater.pubkey` 에 넣는다.
- **완료:** primary 키(key id `6B48037F278A2CEF`)가 `pubkey` 에 들어 있고, 같은 공개 키와
  break-glass 공개 키가 `crates/acc-update/keys/` 에서 앱에 컴파일된다. 개인 키는 CI secret 과 오프라인
  백업에만 있다 — 보관 / break-glass / 교체 절차는 [remote-update.md §7](./remote-update.md).
  `pubkey` 를 빈 문자열로 되돌리면 업데이터는 `notConfigured` 로 꺼진다.

### 2.3 배포 호스트

`plugins.updater.endpoints` 는 공개 저장소 `minimirror1/acc-releases` 의 **고정 태그 릴리즈
`stable`** 이다(canary 는 `.../download/canary/latest.json`, 앱에 컴파일됨):

```
https://github.com/minimirror1/acc-releases/releases/download/stable/latest.json
```

- 채움은 CI 릴레이가 한다 — [remote-update.md §1–§3](./remote-update.md). 회사 호스트 / 홍콩 미러가
  생기면 이 목록 앞에 추가한다(`acc-update` `DEFAULT_ENDPOINTS` 와 같이; 테스트가 둘을 묶는다).
- 릴리즈 빌드에서 `http://` 엔드포인트는 **하드 에러**다(개발 빌드에서는 경고).
- 엔드포인트 URL 에는 `{{target}}` / `{{arch}}` / `{{current_version}}` 치환자를 쓸 수 있다.
  아키텍처별로 JSON 을 쪼갤 거라면 `/acc/{{arch}}/latest.json` 같은 형태로 바꾼다.

---

## 3. 릴리즈 체크리스트

### 3.1 버전 올리기

- [ ] `app/src-tauri/tauri.conf.json` `version` 수정 (정본)
- [ ] `app/src-tauri/Cargo.toml` `version` 동일하게
- [ ] `app/package.json` `version` 동일하게
- [ ] `app/src-tauri/Cargo.lock` 갱신 (`cargo check` 한 번이면 된다)

### 3.2 릴리즈 노트

- [ ] `app/src/data/release-notes.ts` 의 `RAW_RELEASE_NOTES` **맨 앞**에 새 항목 추가
      (버전 4자리 표기, `date` ISO, `headline`, `items[]`, `icon` 은
      `routes/release-notes/icons.ts` 의 키 중 하나)
- [ ] `pnpm test` — `src/data/release-notes.test.ts` 가 "최신 카탈로그 항목 == 앱 버전"을
      강제한다. 노트를 빠뜨리면 여기서 깨진다.
- [ ] **앱 내 매뉴얼** (`app/src/manual/{ko,en}/*.md`, 규칙: `docs/manual/CONTENT-GUIDE.md`):
      이번 릴리즈에서 바뀐 화면·라벨·동작을 한국어 원문에 먼저 반영하고 영어 번역을 맞춘다.
      새 기능이면 토픽 frontmatter `since: X.Y.Z` 또는 본문 `> [!SINCE X.Y.Z]` 를 붙이고,
      보드 펌웨어가 필요한 기능은 `firmware:` / `> [!WARNING]` 으로 표시한다.
      `pnpm test` 가 ko/en 토픽·앵커 동일성, 화면 키 커버리지, 링크·버전 형식을 검사한다.

### 3.3 Windows 에서 빌드 + 서명

**정규 경로는 CI 다:** 버전을 올려 커밋한 뒤 `vX.Y.Z`(stable) 또는 `vX.Y.Z-rc.N`(canary) 태그를
push 하면 `.github/workflows/release.yml` 이 서명된 NSIS 설치 파일과 서명된 `latest.json` 을
게시한다(§3.4–3.5 는 CI 가 대신한다). 아래 수동 절차는 CI 를 쓸 수 없을 때만.

Windows 머신 / Windows CI 러너에서만 가능하다.

```powershell
# 업데이터 아티팩트 서명용 (createUpdaterArtifacts=true 이므로 필수)
$env:TAURI_SIGNING_PRIVATE_KEY      = "$HOME\.tauri\acc-updater.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<키 암호>"

cd app
pnpm install
pnpm tauri build
```

- `bundle.targets = ["nsis", "msi"]` 이므로 NSIS 설치 프로그램과 MSI 가 함께 나온다.
- 코드 서명은 번들러가 thumbprint 로 `signtool` 을 불러 **자동으로** 한다.
- 산출물 경로는 빌드 로그 끝의 `Finished ... bundles at:` 목록이 정확하다
  (`app/src-tauri/target/release/bundle/nsis/*.exe`, `.../msi/*.msi`, 그리고
  `createUpdaterArtifacts` 덕에 각 설치 파일 옆에 `*.sig`).
- [ ] 로그에 서명 실패/건너뜀이 없는지 확인

**인증서 없는 머신에서 로컬 확인만 하고 싶을 때** — 설정을 고치지 말고 오버라이드한다:

```powershell
# app/src-tauri/tauri.unsigned.conf.json — 커밋하지 않는다
# { "bundle": { "windows": { "certificateThumbprint": null }, "createUpdaterArtifacts": false } }
pnpm tauri build --config tauri.unsigned.conf.json
```

(인라인 JSON 을 `--config` 에 넘기는 것도 되지만 셸 따옴표 이스케이프가 번거로워서 파일로
넘기는 쪽을 권한다. `--config` 는 기본 설정 위에 **병합**되며 `null` 은 값을 지운다.)

### 3.4 서명 검증

- [ ] `signtool verify /pa /v <installer>.exe` — Authenticode 체인 + 타임스탬프
- [ ] `(Get-AuthenticodeSignature <installer>.exe).SignerCertificate.Thumbprint` 가
      `B0D36C34862565DF05AF6CE4C71430F702E36ADB` 와 일치
- [ ] `*.sig` 파일이 설치 파일마다 생성됨 (업데이터 서명)

### 3.5 업데이터 JSON + 아티팩트 발행

> CI(`release.yml` / `promote.yml`)가 `scripts/release-tools/make-manifest.mjs` 로 아래 형식에 `acc`
> 블록을 더한 매니페스트를 만들고 `latest.json.minisig` 로 서명한다. 손으로 쓸 때도 그 스크립트를
> 쓴다 — 서명 없는 `latest.json` 은 앱이 거부한다.

- [ ] 설치 파일을 배포 호스트에 업로드 (HTTPS)
- [ ] `latest.json` 을 아래 형식으로 작성해 `endpoints` 경로에 올린다
- [ ] `signature` 값은 해당 설치 파일의 **`.sig` 파일 내용 전체**를 그대로 붙여넣는다

```json
{
  "version": "1.1.18",
  "notes": "릴리즈 노트 요약 (앱의 업데이트 UI 에 표시)",
  "pub_date": "2026-10-02T00:00:00Z",
  "platforms": {
    "windows-x86_64-nsis": {
      "signature": "<nsis -setup.exe.sig 내용>",
      "url": "https://<배포호스트>/acc/1.1.18/Animatronics%20Control%20Center_1.1.18_x64-setup.exe"
    }
  }
}
```

- `version` 은 설치 파일을 빌드한 버전과 **정확히** 같아야 한다(서명의 trusted comment 에
  `version:` 으로 묶여 있다). Tauri v2 에는 v1 의 `allowDowngrades` 가 없다: 무엇을 설치할지는
  `acc-update` 의 `policy::decide` 가 정하고, 앱은 그 결정을 플러그인의 `version_comparator` 로
  넘긴다. 매니페스트의 `version` 으로는 절대 다운그레이드하지 않으며, 이전 버전으로 돌아가는 유일한
  길은 `acc.previous` 다(crash loop 시 자동) — [remote-update.md §5](./remote-update.md).
- ARM64 도 발행한다면 `"windows-aarch64"` 키를 추가한다(§7).
- URL 에 공백이 있으면 퍼센트 인코딩한다(제품명에 공백이 있다).
- [ ] 이전 버전 JSON/아티팩트는 지우지 않는다 — 롤백 경로다.

### 3.6 설치 → 업데이트 왕복 검증

- [ ] 이전 버전 설치 → 실행 → 타이틀바 배지가 **이전** 버전
- [ ] 타이틀바 배지 클릭 → 릴리즈 노트 → **업데이트 확인** 버튼
- [ ] 새 버전이 감지되고 `<버전> 설치` 로 바뀜
- [ ] 설치 → 앱 재시작 후 배지가 **새** 버전
- [ ] 릴리즈 노트 최신 항목이 "현재 설치됨" 으로 표시됨
- [ ] 기존 설정/비밀값이 유지됨 (`acc-core` 설정 경로는 버전과 무관)

> 이 절(3.3 ~ 3.6)은 **Linux 개발 호스트에서 실행할 수 없다** — §8.

---

## 4. 업데이트 UI 가 어디에 있는지

- `app/src/ipc/updater.ts` — `checkForUpdate()` / `installUpdate()` / `relaunchApp()`.
  UI 코드가 Tauri 플러그인 모듈을 직접 부르지 않도록 `src/ipc/*` 규약을 따른다.
- `app/src/routes/release-notes/UpdateCheckButton.tsx` — 릴리즈 노트 헤더의 수동 확인 버튼.
- 권한: `app/src-tauri/capabilities/default.json` 의 `updater:default`, `process:allow-restart`.
- `installUpdate()` 는 `downloadAndInstall()` 후 `relaunch()` 를 부른다 — Windows 에서는
  설치 프로그램이 앱을 종료시키므로 `relaunch()` 는 다른 플랫폼용 안전망이다.
  `relaunchApp()` 은 `AppInstance.Restart` 의 대체물이다(architecture.md §8.2 항목 6).
- **테마 변경용 재시작은 되살리지 않는다** (§5.2 에서 요구 자체가 제거됨).

### 아직 없는 것

- **주기적/자동 업데이트 확인.** 현재는 수동 버튼 하나뿐이다. 엔드포인트와 공개 키가
  자리표시자인 동안에는 자동 확인이 의미가 없다. 키/호스트가 확정되면 시작 시 1회 +
  N시간마다 확인을 붙이는 것이 다음 단계다.
- **다운로드 진행률 UI.** `downloadAndInstall()` 의 진행 콜백을 쓰지 않는다.

---

## 5. 서명이 두 종류라는 점

둘을 섞지 않는다. 역할도, 키도, 보관 위치도 다르다.

| | 코드 서명 (Authenticode) | 업데이터 서명 (minisign) |
|---|---|---|
| 무엇을 보호하나 | 설치 파일의 발행자 신원 | 업데이터가 내려받은 바이트의 무결성 |
| 누가 검증하나 | Windows / SmartScreen | `tauri-plugin-updater` (앱 안) |
| 키 | X.509 인증서 + 개인 키 (`.pfx` → 인증서 저장소) | minisign 키쌍 (`.key` / `.key.pub`) |
| 설정 위치 | `bundle.windows.certificateThumbprint` | `plugins.updater.pubkey` |
| 빌드 시 입력 | Windows 인증서 저장소 | `TAURI_SIGNING_PRIVATE_KEY` (+ 암호) |
| 유실 시 | 새 인증서로 재서명 (기존 설치본 영향 없음) | **기존 설치본이 업데이트를 못 받는다** — 수동 재배포 필요 |

minisign 개인 키 유실의 파급이 더 크다. 백업을 따로 둔다.

---

## 6. 비밀값은 어디에 두는가

**git 트리에는 절대 두지 않는다.**

| 비밀값 | 보관 위치 |
|---|---|
| 코드 서명 `.pfx` + 암호 | Windows 인증서 저장소(개인 키 비내보내기) / CI secret. `.gitignore` 의 `*.pfx` |
| minisign 개인 키 (`*.key`) | 릴리즈 머신 `~/.tauri/` 또는 CI secret. `.gitignore` 의 `*.key` |
| minisign 키 암호 | CI secret (`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) |
| 백엔드 API 키 | 앱 런타임 보관소 — 릴리즈 절차와 무관 |

공개해도 되는 것: `plugins.updater.pubkey`(공개 키), `certificateThumbprint`(지문은 비밀이
아니다), `AnimatronicsControlCenter.cer`(공개 인증서).

---

## 7. 아키텍처 (x64 / ARM64) — **결정 대기**

migration-status.md §11 의 **BLOCKED #13**. 이 문서는 결정하지 않는다.

- 레거시 `Properties/PublishProfiles/FolderProfile.pubxml` 은 **ARM64** 로 퍼블리시했고,
  `.csproj` 의 `RuntimeIdentifiers` 는 `win-x86;win-x64;win-arm64` 였다.
- Tauri 기본값은 호스트 아키텍처(보통 x64) 하나다. 둘 다 내려면:

```powershell
rustup target add aarch64-pc-windows-msvc
pnpm tauri build --target x86_64-pc-windows-msvc
pnpm tauri build --target aarch64-pc-windows-msvc
```

- 둘 다 내는 경우 `latest.json` 의 `platforms` 에 `windows-x86_64` 와 `windows-aarch64` 를
  모두 넣는다. 한쪽만 넣으면 그 아키텍처의 클라이언트만 업데이트를 받는다.
- 현장 PC 의 실제 아키텍처 구성이 확인되면 둘 중 하나로 정리한다. 그때까지 **둘 다 선택
  가능(optional)** 으로 둔다.

---

## 8. 이 호스트(Linux)에서 검증하지 못한 것

Phase 12 는 설정과 문서까지만 끝냈다. 아래는 Windows 머신/러너에서만 확인 가능하다.

| 항목 | 이유 |
|---|---|
| `pnpm tauri build` (NSIS / MSI) | glib / webkit2gtk / pkg-config 없음, Windows 번들러 없음 |
| `signtool` 코드 서명 + 검증 | Windows 인증서 저장소 없음, 인증서 미설치 |
| `.sig` 생성 | minisign 키쌍 미생성 |
| 설치 → 업데이트 → 적용 왕복 (§3.6) | 위 전부에 의존 |
| 아이콘이 실제 설치본/작업표시줄에 뜨는 모습 | 번들 빌드 필요 |

호스트에서 확인한 것: `pnpm typecheck` / `pnpm lint` / `pnpm test`,
`cargo test` + `clippy` (acc-protocol / acc-core / acc-xbee / acc-backend),
`tauri.conf.json` 의 설정 불변식(`src/test/release-config.test.ts`),
`tauri icon` 아이콘 세트 생성.

---

## 9. 아이콘 자산

`app/app-icon.png` (1024×1024) 가 소스고, `app/src-tauri/icons/` 는 거기서 생성한다:

```bash
cd app
pnpm tauri icon app-icon.png
rm -rf src-tauri/icons/android src-tauri/icons/ios   # 데스크톱 전용 앱
```

생성물: `32x32.png` / `64x64.png` / `128x128.png` / `128x128@2x.png` / `icon.ico`(6종 크기
내장) / `icon.icns` / `Square*Logo.png` + `StoreLogo.png`.
`tauri.conf.json` `bundle.icon` 이 가리키는 5개 파일이 전부 존재하는지는
`src/test/release-config.test.ts` 가 검사한다 (`icon.icns` 가 빠져 있던 상태를 잡으려고 넣은
검사다).

- **TODO (디자인):** `app-icon.png` 는 아직 **단색 자리표시자**(`#2563EB` 평면)다. 레거시
  `Assets/*.png` 5종도 똑같이 단색 평면(`#0078D7`)이라 가져올 원본이 없었다. 실제 로고가
  나오면 `app-icon.png` 하나만 1024×1024 로 교체하고 위 명령을 다시 돌리면 된다.

---

## 10. NSIS / MSI 설정에서 짚어둘 것

- **`nsis.installMode = "currentUser"`** (Tauri 기본값). 사용자 단위 설치라 UAC 승격이 없고,
  그래서 업데이트도 관리자 권한 없이 적용된다. MSIX 사이드로드의 사용자 단위 설치와 같은
  성격이다. 기기 전체 설치가 필요해지면 `"perMachine"` 으로 바꾸되, **업데이트마다 UAC
  프롬프트가 생긴다**는 점을 감수해야 한다.
- **`nsis.languages = ["Korean", "English"]`**, `displayLanguageSelector = false` — 설치
  프로그램은 시스템 언어를 따른다. 앱 i18n 기본값이 한국어인 것과 맞춘다.
- **`updater.windows.installMode = "passive"`** — 업데이트 적용 시 진행률만 보여주고 사용자
  상호작용을 요구하지 않는다.
- **MSI(`wix`) 는 기본 설정 그대로** 둬서 en-US 로 나온다. NSIS 가 권장 경로이고 MSI 는
  기업 배포(GPO)용 보조 산출물이다. 한국어 MSI 가 필요해지면 `bundle.windows.wix.language`
  를 지정한다.
- **WebView2 런타임** — `webviewInstallMode = embedBootstrapper`(Phase 5a). bootstrapper(약 1.8 MB)를
  설치 파일에 넣어 두므로 받으러 가지는 않지만, bootstrapper 가 런타임을 받으므로 **설치 시점에 인터넷은 여전히
  필요**하다. 완전 오프라인이 필요하면 `offlineInstaller`(약 +127 MB). 같은 파일을 런처가 WebView2 복구에 쓴다
  (`docs/remote-update.md` §10 "설치 파일에 넣기").
- **런처 sidecar** — Windows 빌드는 `tauri.windows.conf.json` 이 병합되어 `acc-launcher.exe` 를 함께 설치하고,
  `beforeBuildCommand` 가 `pnpm build:launcher` 로 런처를 먼저 빌드한다. Windows 에서 `tauri dev` 나 앱 crate 의
  `cargo` 명령만 돌릴 때는 `app/` 에서 `pnpm build:launcher` 를 먼저 한 번 실행한다(없으면 tauri-build 가 실패한다).
