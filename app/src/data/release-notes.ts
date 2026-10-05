/**
 * Port of `Core/Utilities/ReleaseNotesCatalog.cs` + `Core/Models/ReleaseNote.cs`. Newest entry
 * first. Content (title/body/headline) is product history and keeps the original Korean copy
 * verbatim — only UI chrome around it goes through i18n.
 *
 * Segoe Fluent Icons glyphs don't exist outside WinUI, so each item carries a stable icon *key*
 * instead of a raw glyph codepoint; `routes/release-notes/icons.ts` maps keys to lucide-react
 * components for rendering.
 */

export type ReleaseNoteIconKey =
  | "shield"
  | "sync"
  | "warning"
  | "file"
  | "play"
  | "repeat"
  | "settings"
  | "theme"
  | "filter"
  | "power"
  | "clock"
  | "cloud"
  | "view"
  | "error"
  | "plug"
  | "edit";

export interface ReleaseNoteItem {
  icon: ReleaseNoteIconKey;
  title: string;
  body: string;
}

export interface ReleaseNote {
  version: string;
  date: string;
  headline: string;
  items: ReleaseNoteItem[];
  /** Display form used in headers/tags/commit titles (e.g. `v1.1.17.0`). */
  displayVersion: string;
}

interface RawReleaseNote {
  version: string;
  date: string;
  headline: string;
  items: ReleaseNoteItem[];
}

const RAW_RELEASE_NOTES: RawReleaseNote[] = [
  {
    version: "1.1.18.0",
    date: "2026-10-06",
    headline: "장치와 모션 파일을 주고받습니다.",
    items: [
      {
        icon: "file",
        title: "모션 파일 주고받기",
        body: "장치 상세의 '모션' 탭에서 장치 Motion 폴더의 파일 목록을 보고, 고른 파일만 받을 수 있습니다. PC 파일을 골라 이름을 바꿔 보낼 수도 있습니다. 최대 2MB까지이고, CRC32로 양쪽 내용이 같은지 확인합니다.",
      },
      {
        icon: "sync",
        title: "전송 진행 표시와 취소",
        body: "진행 막대, 속도, 남은 시간, 이번 전송의 재시도 횟수를 보여줍니다. 취소 버튼으로 언제든 멈출 수 있고, 보내다 취소해도 장치에 반쪽짜리 파일이 남지 않습니다.",
      },
      {
        icon: "repeat",
        title: "무선이 나빠도 이어서 전송",
        body: "빠진 조각은 다시 요청하고, 1초 넘게 아무 응답이 없으면 같은 명령을 다시 보냅니다(최대 5번). 장치가 거절하면(파일 없음, 용량 초과, 사용 중, 잘못된 경로) 기다리지 않고 바로 이유를 보여줍니다.",
      },
      {
        icon: "view",
        title: "펌웨어·XBee 프로토콜 버전 보기",
        body: "장치 상세 머리글의 주소 옆에 펌웨어 버전과 XBee 프로토콜 버전을 0.0.0.0 형식으로 보여줍니다. 새로고침 버튼으로 다시 조회할 수 있고, 응답이 없는 장치는 '—'로 표시합니다.",
      },
    ],
  },
  {
    version: "1.1.17.1",
    date: "2026-09-23",
    headline: "쓰고 있는 버전과 변경 내역을 앱에서 바로 봅니다.",
    items: [
      {
        icon: "view",
        title: "타이틀바에 버전 표시",
        body: "지금 실행 중인 버전이 앱 이름 옆에 늘 보입니다.",
      },
      {
        icon: "file",
        title: "릴리즈 노트 보기",
        body: "버전을 누르면 이 창이 열립니다. 지금까지 나온 버전의 변경 내용을 모두 볼 수 있습니다.",
      },
    ],
  },
  {
    version: "1.1.17.0",
    date: "2026-09-23",
    headline: "파일을 잘림 없이 주고받습니다.",
    items: [
      {
        icon: "warning",
        title: "잘린 파일로 덮어쓰지 않습니다",
        body: "장치가 파일을 잘라서 보내면 경고를 띄우고 저장을 막습니다. 예전에는 잘린 내용을 그대로 저장해 장치의 원본 뒷부분이 사라졌습니다.",
      },
      {
        icon: "file",
        title: "한 번에 보낼 수 있는 크기가 4배로",
        body: "설정 파일을 512바이트까지만 주고받던 것을 2048바이트로 늘렸습니다. 장치 쪽 펌웨어도 함께 올려야 적용됩니다.",
      },
    ],
  },
  {
    version: "1.1.16.0",
    date: "2026-09-23",
    headline: "장치에 정확한 시각을 보냅니다.",
    items: [
      {
        icon: "clock",
        title: "인터넷 표준시에 맞춥니다",
        body: "시작할 때와 한 시간마다 인터넷 시간 서버에서 시각을 받아옵니다. PC 시계는 바꾸지 않고 차이만 기억했다가 장치에 보낼 때 반영합니다. 받아오지 못하면 PC 시계를 씁니다.",
      },
      {
        icon: "sync",
        title: "서머타임이 자동으로 반영됩니다",
        body: "국가별 고정 시차 대신 지역 이름으로 시간대를 고릅니다. 서머타임이 시작되고 끝나는 날짜가 자동으로 적용됩니다.",
      },
    ],
  },
  {
    version: "1.1.15.0",
    date: "2026-07-16",
    headline: "서버 연결에 인증이 생겼습니다.",
    items: [
      {
        icon: "shield",
        title: "API 키로 서버에 인증합니다",
        body: "서버에 보내는 요청마다 키를 함께 보냅니다. 키는 윈도우 자격 증명 저장소에 보관합니다.",
      },
      {
        icon: "settings",
        title: "키가 없으면 시작할 때 물어봅니다",
        body: "키가 저장돼 있지 않으면 앱을 켤 때 입력 창이 뜹니다.",
      },
    ],
  },
  {
    version: "1.1.14.0",
    date: "2026-07-16",
    headline: "장치 오류를 화면에서 바로 봅니다.",
    items: [
      {
        icon: "error",
        title: "오류 상태 표시",
        body: "장치에 오류가 있으면 대시보드와 장치 상세 화면에 함께 표시합니다.",
      },
      {
        icon: "settings",
        title: "오류 해제 버튼",
        body: "장치 상세 화면에서 오류 상태를 지울 수 있습니다.",
      },
      {
        icon: "power",
        title: "Power 탭 한글 표기",
        body: "전원 탭의 영문 라벨을 한글로 바꿨습니다.",
      },
    ],
  },
  {
    version: "1.1.11.0",
    date: "2026-06-18",
    headline: "모션을 반복 재생할 수 있습니다.",
    items: [
      {
        icon: "repeat",
        title: "반복 재생",
        body: "장치 상세 화면에서 모션을 반복 재생합니다.",
      },
      {
        icon: "cloud",
        title: "운영시간을 서버에 저장",
        body: "장치별 운영시간 일정을 서버에 올려 둡니다.",
      },
      {
        icon: "sync",
        title: "주기 확인을 한 곳에서",
        body: "장치 상태를 주기적으로 묻는 동작이 화면마다 따로 돌던 것을 한 곳으로 모았습니다.",
      },
    ],
  },
  {
    version: "1.1.10.0",
    date: "2026-05-20",
    headline: "운영시간 관리 화면이 정리됐습니다.",
    items: [
      {
        icon: "clock",
        title: "운영시간 전송 형식 변경",
        body: "장치에 보내는 운영시간 데이터 구조를 새 형식으로 바꿨습니다.",
      },
      {
        icon: "view",
        title: "일정과 휴일 화면 정리",
        body: "일정 표시, 휴일 항목, 장치 동작 버튼의 배치를 다시 잡았습니다.",
      },
      {
        icon: "sync",
        title: "서버 값과 비교",
        body: "장치에 들어 있는 값과 서버 값의 차이를 화면에서 견줘 볼 수 있습니다.",
      },
    ],
  },
  {
    version: "1.1.9.2",
    date: "2026-05-18",
    headline: "화면 테마를 고를 수 있습니다.",
    items: [
      {
        icon: "theme",
        title: "밝게 / 어둡게 / 시스템 설정",
        body: "설정에서 세 가지 중 고릅니다.",
      },
      {
        icon: "settings",
        title: "변경 후 재시작 안내",
        body: "테마를 바꾸면 다시 시작해야 완전히 적용된다고 알려 줍니다.",
      },
    ],
  },
  {
    version: "1.1.9.1",
    date: "2026-05-18",
    headline: "시리얼 모니터가 훨씬 쓸 만해졌습니다.",
    items: [
      {
        icon: "view",
        title: "상태 표시줄",
        body: "보낸 양, 받은 양, 합계, 실시간 수신 여부를 아래쪽에 표시합니다.",
      },
      {
        icon: "filter",
        title: "방향과 장치로 걸러 보기",
        body: "보낸 것만, 받은 것만, 또는 특정 장치 번호만 골라 볼 수 있습니다.",
      },
      {
        icon: "file",
        title: "시각과 방향, 바이트 수 열 추가",
        body: "각 줄에 시각, 방향 화살표, 바이트 수를 함께 보여 줍니다.",
      },
    ],
  },
  {
    version: "1.1.9.0",
    date: "2026-05-15",
    headline: "전원 릴레이를 직접 제어합니다.",
    items: [
      {
        icon: "power",
        title: "Power 탭에서 릴레이 제어",
        body: "흩어져 있던 릴레이 버튼을 전원 탭으로 모았습니다.",
      },
      {
        icon: "view",
        title: "대시보드 카드 정리",
        body: "장치 상태를 더 뚜렷하게 보여 주고, 카드에 마우스를 올리면 제어 버튼이 나옵니다.",
      },
    ],
  },
  {
    version: "1.1.8.0",
    date: "2026-05-13",
    headline: "연결이 자동으로 이어집니다.",
    items: [
      {
        icon: "plug",
        title: "이전 포트에 자동 연결",
        body: "마지막으로 쓰던 포트에 자동으로 붙고, 없으면 장치를 찾아봅니다.",
      },
      {
        icon: "cloud",
        title: "전원 상태를 실시간으로 받습니다",
        body: "서버가 전원 상태 변화를 바로 알려 줍니다. 앱이 주기적으로 묻지 않아도 됩니다.",
      },
      {
        icon: "settings",
        title: "설정 파일 저장과 열기",
        body: "설정을 파일로 저장하고, 설정 창에서 그 파일을 바로 열 수 있습니다.",
      },
    ],
  },
  {
    version: "1.1.7.2",
    date: "2026-05-12",
    headline: "저장 경로와 자동 스크롤을 고쳤습니다.",
    items: [
      {
        icon: "settings",
        title: "서버 설정이 제자리에 저장됩니다",
        body: "서버 설정 파일이 엉뚱한 경로에 저장되던 문제를 고쳤습니다.",
      },
      {
        icon: "view",
        title: "시리얼 모니터 자동 스크롤",
        body: "새 내용이 들어오면 화면이 따라 내려갑니다.",
      },
    ],
  },
  {
    version: "1.1.7.1",
    date: "2026-05-12",
    headline: "서버 적용 버튼 위치를 고쳤습니다.",
    items: [
      {
        icon: "edit",
        title: "적용 버튼 배치 개선",
        body: "서버 값을 적용하는 버튼이 눈에 띄는 자리로 옮겨졌습니다.",
      },
    ],
  },
  {
    version: "1.1.7.0",
    date: "2026-05-12",
    headline: "백엔드 설정과 서버 모니터가 들어왔습니다.",
    items: [
      {
        icon: "settings",
        title: "백엔드 설정 화면 개편",
        body: "서버 접속 정보를 한 화면에서 관리합니다. 잠긴 항목이 무엇인지 표시합니다.",
      },
      {
        icon: "cloud",
        title: "서버 트래픽 표시기와 모니터",
        body: "서버와 주고받는 상황을 표시기로 보여 주고, 모니터 화면에서 자세히 볼 수 있습니다.",
      },
      {
        icon: "edit",
        title: "오브제 매핑 편집",
        body: "장치와 서버 오브제의 연결을 화면에서 고칠 수 있습니다.",
      },
      {
        icon: "file",
        title: "로컬 설정 파일 열기",
        body: "설정 파일이 있는 자리를 버튼 하나로 엽니다.",
      },
    ],
  },
];

/** Newest-first, same order as `ReleaseNotesCatalog.All`. */
export const releaseNotes: ReleaseNote[] = RAW_RELEASE_NOTES.map((note) => ({
  ...note,
  displayVersion: `v${note.version}`,
}));

/** Exact match on the catalog's own (4-part) version string — mirrors `ReleaseNotesCatalog.Find`. */
export function findReleaseNote(version: string | null | undefined): ReleaseNote | undefined {
  if (!version) {
    return undefined;
  }
  return releaseNotes.find((note) => note.version === version);
}

/** Mirrors `ReleaseNotesCatalog.Latest`; the list is never empty. */
export const latestReleaseNote: ReleaseNote = releaseNotes[0];

/**
 * Tauri's version (from `tauri.conf.json` / `package.json`, 3-part semver `major.minor.patch`)
 * and the legacy catalog's versions (4-part WinUI/MSIX `major.minor.patch.revision`) use
 * different shapes. Compare on their shared 3-part prefix so the running app version
 * ("1.1.17") matches the catalog entry that tracks it ("1.1.17.1") instead of requiring an
 * exact string match that can never happen across the two version schemes.
 */
export function versionsMatch(appVersion: string, catalogVersion: string): boolean {
  const prefix = (version: string) => version.split(".").slice(0, 3).join(".");
  return prefix(appVersion) === prefix(catalogVersion);
}

/** Release note whose version tracks the given running app version, if any. */
export function findReleaseNoteForAppVersion(
  appVersion: string | null | undefined,
): ReleaseNote | undefined {
  if (!appVersion) {
    return undefined;
  }
  return releaseNotes.find((note) => versionsMatch(appVersion, note.version));
}
