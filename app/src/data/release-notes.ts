import { isSupportedLanguage, type SupportedLanguage } from "@/i18n/languages";

/**
 * Port of `Core/Utilities/ReleaseNotesCatalog.cs` + `Core/Models/ReleaseNote.cs`. Newest entry
 * first. Content (title/body/headline) is product history: `ko` keeps the original Korean copy
 * verbatim, `en`/`zh` translate it (nothing added). Pick a language with `releaseNoteText`.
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

/** One release-note text in every UI language. */
export type ReleaseNoteText = Record<SupportedLanguage, string>;

/** The text for a UI language (`i18n.language`); anything unsupported reads the Korean original. */
export function releaseNoteText(text: ReleaseNoteText, language: string): string {
  return text[isSupportedLanguage(language) ? language : "ko"];
}

export interface ReleaseNoteItem {
  icon: ReleaseNoteIconKey;
  title: ReleaseNoteText;
  body: ReleaseNoteText;
}

export interface ReleaseNote {
  version: string;
  date: string;
  headline: ReleaseNoteText;
  items: ReleaseNoteItem[];
  /** Display form used in headers/tags/commit titles (e.g. `v1.1.17.0`). */
  displayVersion: string;
}

interface RawReleaseNote {
  version: string;
  date: string;
  headline: ReleaseNoteText;
  items: ReleaseNoteItem[];
}

const RAW_RELEASE_NOTES: RawReleaseNote[] = [
  {
    version: "1.1.20.0",
    date: "2026-11-10",
    headline: {
      ko: "앱이 서명된 새 버전을 스스로 확인하고 설치합니다.",
      en: "The app checks for and installs signed new versions by itself.",
      zh: "应用会自行检查并安装已签名的新版本。",
    },
    items: [
      {
        icon: "sync",
        title: {
          ko: "원격 자동 업데이트",
          en: "Remote automatic updates",
          zh: "远程自动更新",
        },
        body: {
          ko: "앱을 켜고 10초 뒤, 이후 4시간마다 새 버전을 확인합니다. 업데이트 정보(매니페스트)와 설치 파일은 서명을 검증한 뒤에만 사용하며, 서명이 맞지 않으면 설치하지 않습니다. 설정 › 앱의 '업데이트' 카드에서 현재 버전과 채널을 보고, 지금 확인하거나 설치할 수 있습니다.",
          en: "The app checks for a new version 10 seconds after it starts and every 4 hours after that. The update information (manifest) and the installer are used only after their signatures are verified; if a signature doesn't match, nothing is installed. The 'Updates' card in Settings › App shows the current version and channel, and lets you check or install now.",
          zh: "应用启动 10 秒后检查新版本，之后每 4 小时检查一次。更新信息（清单）和安装文件只有在签名验证通过后才会使用；签名不符时不会安装。在设置 › 应用的“更新”卡片中可以查看当前版本和通道，并立即检查或安装。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "설치 전 데이터 스냅샷",
          en: "Data snapshot before installing",
          zh: "安装前的数据快照",
        },
        body: {
          ko: "업데이트를 설치하기 직전에 앱 데이터 폴더를 backups/<이전 버전>/ 에 복사해 둡니다. 최근 두 개만 남깁니다.",
          en: "Right before an update is installed, the app data folder is copied to backups/<previous version>/. Only the two most recent copies are kept.",
          zh: "即将安装更新时，会先将应用数据文件夹复制到 backups/<上一版本>/，只保留最近的两份。",
        },
      },
      {
        icon: "shield",
        title: {
          ko: "안전 모드와 복구 화면",
          en: "Safe mode and recovery screen",
          zh: "安全模式与恢复界面",
        },
        body: {
          ko: "새 버전이 연속으로 정상 시작하지 못하면 안전 모드로 켜지고 복구 화면을 보여 줍니다. 복구 화면에서 업데이트를 확인하고 설치할 수 있으며, 고친 새 버전이 없으면 이전 버전으로 되돌립니다.",
          en: "If a new version fails to start normally on consecutive launches, the app starts in safe mode and shows a recovery screen. There you can check for and install an update; if no fixed version is available, it rolls back to the previous version.",
          zh: "如果新版本连续无法正常启动，应用会以安全模式启动并显示恢复界面。可以在恢复界面检查并安装更新；如果没有修复后的新版本，则回退到上一版本。",
        },
      },
      {
        icon: "cloud",
        title: {
          ko: "stable / canary 채널",
          en: "stable / canary channels",
          zh: "stable / canary 通道",
        },
        body: {
          ko: "업데이트는 stable(일반)과 canary(먼저 써 보는 PC) 두 채널로 나뉩니다. 새 버전은 canary에서 먼저 확인한 뒤 stable에 배포합니다.",
          en: "Updates come in two channels: stable (regular) and canary (PCs that try new versions first). A new version is checked on canary first and then released to stable.",
          zh: "更新分为 stable（常规）和 canary（抢先试用的 PC）两个通道。新版本先在 canary 上确认，然后再发布到 stable。",
        },
      },
      {
        icon: "plug",
        title: {
          ko: "PING 연속 무응답 판정과 누적 성공률",
          en: "Disconnect threshold for PING and cumulative success rate",
          zh: "PING 无响应判定次数与累计成功率",
        },
        body: {
          ko: "진단 › 고급의 '연결 끊김 판정 횟수'(기본 3, 1~20)만큼 PING에 연속으로 응답이 없어야 장치를 연결 끊김으로 표시합니다. 현황 카드와 모바일 웹에는 누적 PING 성공률이 나오며, 장치 상세 점검 탭의 'PING 통계'에서 집계를 초기화할 수 있습니다.",
          en: "A device shows as disconnected only after PING goes unanswered in a row as many times as 'PINGs missed before disconnect' in Diagnostics › Advanced (default 3, 1–20). Overview cards and the mobile web show the cumulative PING success rate, and 'PING statistics' on the Inspect tab of device detail lets you reset the counts.",
          zh: "只有当 PING 连续无响应达到诊断 › 高级中的“断开判定次数”（默认 3，1~20）时，设备才显示为连接断开。概览卡片和手机网页会显示累计 PING 成功率，可在设备详情检查标签页的“PING 统计”中重置统计。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "모바일 로컬 웹 화면 디자인 개선",
          en: "Redesigned mobile LAN web screens",
          zh: "手机局域网网页界面设计改进",
        },
        body: {
          ko: "휴대폰 화면 위에는 '전체 정지'를 가장 눈에 띄게 둔 한 줄 머리글이 고정됩니다. 역할 선택 카드, 대시보드 요약 카드, 장치 카드, 장치 상세의 재생·전원·점검 탭을 새로 다듬고, 밝은 테마와 어두운 테마의 대비와 잠금·오프라인 상태를 더 읽기 쉽게 했습니다.",
          en: "A one-line header that keeps 'Stop all' the most prominent button now stays at the top of the phone screen. The role cards, dashboard summary cards, device cards and the Playback, Power and Inspect tabs of device detail are refreshed, and contrast in light and dark themes and the locked and offline states are easier to read.",
          zh: "手机屏幕顶部固定显示一行标题栏，其中“全部停止”是最醒目的按钮。角色选择卡片、仪表板摘要卡片、设备卡片以及设备详情的播放、电源、检查标签页均已重新设计，浅色和深色主题的对比度以及锁定、离线状态也更易辨认。",
        },
      },
      {
        icon: "error",
        title: {
          ko: "복구 후에도 남던 DEVICE Disconnected 오류 수정",
          en: "Fixed: DEVICE Disconnected error left after recovery",
          zh: "修复恢复后仍残留的 DEVICE Disconnected 错误",
        },
        body: {
          ko: "PING 끊김에서 복구한 장치의 'DEVICE Disconnected' 오류가 서버에 계속 보고될 수 있던 문제를 고쳤습니다. 실제 모터 오류는 그대로 보고합니다.",
          en: "Fixed a problem where the 'DEVICE Disconnected' error could keep being reported to the server after a device recovered from a PING disconnection. Real motor errors are still reported.",
          zh: "修复了设备从 PING 断开中恢复后，“DEVICE Disconnected”错误仍可能持续上报服务器的问题。实际的电机错误照常上报。",
        },
      },
    ],
  },
  {
    version: "1.1.19.0",
    date: "2026-10-20",
    headline: {
      ko: "화면을 현황·설정·진단으로 정리하고, 앱 안에서 매뉴얼을 봅니다.",
      en: "The screens are organized into Overview, Settings and Diagnostics, and the manual opens inside the app.",
      zh: "界面整理为概览、设置、诊断三部分，并可在应用内查看使用手册。",
    },
    items: [
      {
        icon: "filter",
        title: {
          ko: "장치 검색 진행과 누락 장치 알림",
          en: "Device scan progress and missing-device alerts",
          zh: "设备扫描进度与缺失设备提示",
        },
        body: {
          ko: "장치 검색 창에 진행률과 로그가 나오고, 검색이 끝나면 창이 저절로 닫힙니다('완료 시 닫기'를 끄면 열린 채로 남습니다). 검색 결과는 저장된 장치 목록과 비교해서, 저장돼 있는데 찾지 못한 장치는 현황에 안내 배너와 점선 카드로 알려 주고 10초 간격으로 최대 3번 다시 조회합니다.",
          en: "The device scan window shows progress and a log, and closes by itself when the scan finishes (turn off 'Close on completion' to keep it open). Scan results are compared with the saved device list: saved devices that weren't found are flagged on Overview with a notice banner and dashed cards, and are queried again up to 3 times, 10 seconds apart.",
          zh: "设备扫描窗口会显示进度和日志，扫描结束后窗口自动关闭（若关闭“完成后关闭”选项，窗口会保持打开）。扫描结果会与已保存的设备列表比较：已保存但未找到的设备会在概览中以提示横幅和虚线卡片标出，并每隔 10 秒重新查询，最多 3 次。",
        },
      },
      {
        icon: "cloud",
        title: {
          ko: "서버 연결 테스트",
          en: "Server connection test",
          zh: "服务器连接测试",
        },
        body: {
          ko: "진단 › 연결 상태에서 서버 연결을 10단계(URL, DNS, TCP, TLS, HTTP, 응답 지연, API 키, 매장 조회, 서버 시각, 동기화)로 나눠 확인합니다. 실패하면 원인과 조치를 한국어로 알려 주고, 진단 로그는 복사하거나 파일로 저장할 수 있습니다.",
          en: "Diagnostics › Connection status checks the server connection in 10 steps (URL, DNS, TCP, TLS, HTTP, response latency, API key, store lookup, server time, sync). On failure it explains the cause and what to do in Korean, and the diagnostic log can be copied or saved to a file.",
          zh: "在诊断 › 连接状态中，将服务器连接分为 10 个步骤（URL、DNS、TCP、TLS、HTTP、响应延迟、API 密钥、门店查询、服务器时间、同步）进行检查。失败时会用韩语说明原因和处理方法，诊断日志可以复制或保存为文件。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "화면 구성 개편",
          en: "Screen layout overhaul",
          zh: "界面布局改版",
        },
        body: {
          ko: "왼쪽 메뉴가 현황, 설정, 진단 세 개로 줄었습니다. 장치 상세는 재생, 전원, 파일 관리, 점검 탭으로 나뉩니다. 제목 표시줄에는 서버와 시계 상태 칩이 생겼고, 누르면 진단 › 연결 상태로 이동합니다.",
          en: "The left menu is down to three entries: Overview, Settings and Diagnostics. Device details are split into the Playback, Power, Files and Inspect tabs. The title bar gained server and clock status chips; clicking one opens Diagnostics › Connection status.",
          zh: "左侧菜单精简为概览、设置、诊断三项。设备详情分为播放、电源、文件、检查选项卡。标题栏新增了服务器和时钟状态标签，点击后会前往诊断 › 连接状态。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "앱 안 매뉴얼",
          en: "In-app manual",
          zh: "应用内使用手册",
        },
        body: {
          ko: "제목 표시줄의 '매뉴얼' 버튼으로 열고, 목차와 색인으로 찾아갈 수 있습니다. 검색은 비슷한 말과 오타도 찾아 줍니다. 어느 화면에서든 F1 키나 화면의 ? 버튼을 누르면 지금 보고 있는 화면의 도움말이 바로 열립니다.",
          en: "Open it with the 'Manual' button in the title bar and find topics through the table of contents and the index. Search also matches similar words and tolerates typos. On any screen, pressing F1 or the screen's ? button opens the help for the screen you're looking at.",
          zh: "通过标题栏的“使用手册”按钮打开，可通过目录和索引查找内容。搜索时用近义词或输错字也能找到结果。在任何界面按 F1 键或界面上的 ? 按钮，都会直接打开当前界面的帮助。",
        },
      },
      {
        icon: "shield",
        title: {
          ko: "안정성 수정",
          en: "Stability fixes",
          zh: "稳定性修复",
        },
        body: {
          ko: "서버 연결 테스트를 취소한 직후 다시 실행해도 서로 엉키지 않습니다. 연결한 뒤 설정을 저장하지 못하면 포트 연결을 닫고 '연결 끊김'으로 표시합니다(예전에는 화면만 끊김으로 보이고 포트는 열려 있었습니다). 모션 파일 이름이 '.'이면 보내기 전에 올바르지 않은 이름이라고 알려 줍니다.",
          en: "If you run the server connection test again right after cancelling it, the two runs no longer get mixed up. If the settings can't be saved after connecting, the port is closed and shown as 'Disconnected' (previously, only the screen showed it as disconnected while the port stayed open). A motion file named '.' is reported as an invalid name before sending.",
          zh: "取消服务器连接测试后立即重新运行，两次运行不会再互相干扰。连接后如果无法保存设置，会关闭端口并显示为“已断开”（以前只是界面显示断开，端口仍处于打开状态）。动作文件名为“.”时，会在发送前提示名称无效。",
        },
      },
      {
        icon: "warning",
        title: {
          ko: "전체 정지 단축키(Esc)가 입력 중에는 동작하지 않습니다",
          en: "The Stop All shortcut (Esc) doesn't work while typing",
          zh: "输入时“全部停止”快捷键（Esc）不起作用",
        },
        body: {
          ko: "입력란이나 선택 목록에 커서가 있을 때, 또는 Ctrl·Alt·Shift·Windows 키를 함께 누르고 있을 때는 Esc가 전체 정지 확인 창을 열지 않습니다. 입력하다 Esc를 눌러도 장치를 멈추려는 창이 뜨지 않습니다. 전체 정지 버튼은 그대로입니다.",
          en: "When the cursor is in an input box or a selection list, or while Ctrl, Alt, Shift or the Windows key is held down, Esc doesn't open the Stop All confirmation. Pressing Esc while typing no longer brings up a window for stopping the devices. The Stop All button is unchanged.",
          zh: "光标位于输入框或选择列表中，或同时按住 Ctrl、Alt、Shift、Windows 键时，Esc 不会打开“全部停止”确认窗口。输入时按 Esc 也不会弹出停止设备的窗口。“全部停止”按钮保持不变。",
        },
      },
    ],
  },
  {
    version: "1.1.18.0",
    date: "2026-10-06",
    headline: {
      ko: "장치와 모션 파일을 주고받습니다.",
      en: "Exchange motion files with devices.",
      zh: "与设备互传动作文件。",
    },
    items: [
      {
        icon: "file",
        title: {
          ko: "모션 파일 주고받기",
          en: "Sending and receiving motion files",
          zh: "收发动作文件",
        },
        body: {
          ko: "장치 상세의 '모션' 탭에서 장치 Motion 폴더의 파일 목록을 보고, 고른 파일만 받을 수 있습니다. PC 파일을 골라 이름을 바꿔 보낼 수도 있습니다. 최대 2MB까지이고, CRC32로 양쪽 내용이 같은지 확인합니다.",
          en: "On the 'Motion' tab of device details you can see the files in the device's Motion folder and receive only the ones you pick. You can also pick a file on the PC and send it under a different name. Files can be up to 2MB, and CRC32 confirms that both sides have the same content.",
          zh: "在设备详情的“动作”选项卡中，可以查看设备 Motion 文件夹的文件列表，并只接收选中的文件。也可以选择 PC 上的文件，改名后发送。最大 2MB，并通过 CRC32 确认两端内容一致。",
        },
      },
      {
        icon: "sync",
        title: {
          ko: "전송 진행 표시와 취소",
          en: "Transfer progress and cancellation",
          zh: "传输进度显示与取消",
        },
        body: {
          ko: "진행 막대, 속도, 남은 시간, 이번 전송의 재시도 횟수를 보여줍니다. 취소 버튼으로 언제든 멈출 수 있고, 보내다 취소해도 장치에 반쪽짜리 파일이 남지 않습니다.",
          en: "Shows a progress bar, the speed, the time remaining and this transfer's retry count. The Cancel button stops it at any time, and cancelling a send leaves no half-written file on the device.",
          zh: "显示进度条、速度、剩余时间以及本次传输的重试次数。可随时用取消按钮停止，发送中途取消也不会在设备上留下不完整的文件。",
        },
      },
      {
        icon: "repeat",
        title: {
          ko: "무선이 나빠도 이어서 전송",
          en: "Transfers keep going on a poor wireless link",
          zh: "无线信号差也能继续传输",
        },
        body: {
          ko: "빠진 조각은 다시 요청하고, 1초 넘게 아무 응답이 없으면 같은 명령을 다시 보냅니다(최대 5번). 장치가 거절하면(파일 없음, 용량 초과, 사용 중, 잘못된 경로) 기다리지 않고 바로 이유를 보여줍니다.",
          en: "Missing pieces are requested again, and if there is no response for more than 1 second the same command is sent again (up to 5 times). If the device refuses (file not found, too large, busy, invalid path), the reason is shown right away instead of waiting.",
          zh: "缺失的片段会重新请求；超过 1 秒没有任何响应时，会重新发送同一命令（最多 5 次）。设备拒绝时（文件不存在、容量超限、正在使用、路径错误），不会等待，而是立即显示原因。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "펌웨어·XBee 프로토콜 버전 보기",
          en: "Firmware and XBee protocol versions",
          zh: "查看固件与 XBee 协议版本",
        },
        body: {
          ko: "장치 상세 머리글의 주소 옆에 펌웨어 버전과 XBee 프로토콜 버전을 0.0.0.0 형식으로 보여줍니다. 새로고침 버튼으로 다시 조회할 수 있고, 응답이 없는 장치는 '—'로 표시합니다.",
          en: "Next to the address in the device details header, the firmware version and the XBee protocol version are shown in 0.0.0.0 format. The refresh button queries them again, and a device that doesn't answer shows '—'.",
          zh: "在设备详情标题的地址旁边，以 0.0.0.0 格式显示固件版本和 XBee 协议版本。可用刷新按钮重新查询，无响应的设备显示“—”。",
        },
      },
    ],
  },
  {
    version: "1.1.17.1",
    date: "2026-09-23",
    headline: {
      ko: "쓰고 있는 버전과 변경 내역을 앱에서 바로 봅니다.",
      en: "See the version you're using and its change history right in the app.",
      zh: "在应用中直接查看正在使用的版本和变更记录。",
    },
    items: [
      {
        icon: "view",
        title: {
          ko: "타이틀바에 버전 표시",
          en: "Version in the title bar",
          zh: "标题栏显示版本",
        },
        body: {
          ko: "지금 실행 중인 버전이 앱 이름 옆에 늘 보입니다.",
          en: "The version that is running now is always shown next to the app name.",
          zh: "当前运行的版本始终显示在应用名称旁边。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "릴리스 노트 보기",
          en: "Viewing the release notes",
          zh: "查看发行说明",
        },
        body: {
          ko: "버전을 누르면 이 창이 열립니다. 지금까지 나온 버전의 변경 내용을 모두 볼 수 있습니다.",
          en: "Clicking the version opens this window. It shows the changes in every version released so far.",
          zh: "点击版本会打开此窗口。可以查看迄今为止所有版本的变更内容。",
        },
      },
    ],
  },
  {
    version: "1.1.17.0",
    date: "2026-09-23",
    headline: {
      ko: "파일을 잘림 없이 주고받습니다.",
      en: "Files are sent and received in full, without being cut off.",
      zh: "收发文件不再被截断。",
    },
    items: [
      {
        icon: "warning",
        title: {
          ko: "잘린 파일로 덮어쓰지 않습니다",
          en: "No more overwriting with truncated files",
          zh: "不再用被截断的文件覆盖",
        },
        body: {
          ko: "장치가 파일을 잘라서 보내면 경고를 띄우고 저장을 막습니다. 예전에는 잘린 내용을 그대로 저장해 장치의 원본 뒷부분이 사라졌습니다.",
          en: "If the device sends a file cut short, a warning appears and saving is blocked. Previously, the truncated content was saved as is, and the end of the original file on the device was lost.",
          zh: "设备发送的文件被截断时，会显示警告并阻止保存。以前会直接保存被截断的内容，导致设备原文件的后半部分丢失。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "한 번에 보낼 수 있는 크기가 4배로",
          en: "4 times as much data per transfer",
          zh: "单次可发送的大小提高到 4 倍",
        },
        body: {
          ko: "설정 파일을 512바이트까지만 주고받던 것을 2048바이트로 늘렸습니다. 장치 쪽 펌웨어도 함께 올려야 적용됩니다.",
          en: "The size limit for exchanging settings files was raised from 512 bytes to 2048 bytes. The device-side firmware must be updated as well for this to take effect.",
          zh: "设置文件原先最多只能收发 512 字节，现已提高到 2048 字节。设备端固件也需要一并升级才能生效。",
        },
      },
    ],
  },
  {
    version: "1.1.16.0",
    date: "2026-09-23",
    headline: {
      ko: "장치에 정확한 시각을 보냅니다.",
      en: "Devices now receive the exact time.",
      zh: "向设备发送准确的时间。",
    },
    items: [
      {
        icon: "clock",
        title: {
          ko: "인터넷 표준시에 맞춥니다",
          en: "Synced to internet standard time",
          zh: "与互联网标准时间同步",
        },
        body: {
          ko: "시작할 때와 한 시간마다 인터넷 시간 서버에서 시각을 받아옵니다. PC 시계는 바꾸지 않고 차이만 기억했다가 장치에 보낼 때 반영합니다. 받아오지 못하면 PC 시계를 씁니다.",
          en: "The time is fetched from an internet time server at startup and every hour. The PC clock isn't changed: only the difference is remembered and applied when the time is sent to devices. If the time can't be fetched, the PC clock is used.",
          zh: "启动时以及每小时从互联网时间服务器获取时间。不会更改 PC 时钟，只记住差值，在发送给设备时加以修正。无法获取时使用 PC 时钟。",
        },
      },
      {
        icon: "sync",
        title: {
          ko: "서머타임이 자동으로 반영됩니다",
          en: "Daylight saving time is applied automatically",
          zh: "自动应用夏令时",
        },
        body: {
          ko: "국가별 고정 시차 대신 지역 이름으로 시간대를 고릅니다. 서머타임이 시작되고 끝나는 날짜가 자동으로 적용됩니다.",
          en: "Time zones are picked by region name instead of a fixed offset per country. The dates daylight saving time starts and ends are applied automatically.",
          zh: "按地区名称选择时区，而不是按国家/地区的固定时差。夏令时开始和结束的日期会自动生效。",
        },
      },
    ],
  },
  {
    version: "1.1.15.0",
    date: "2026-07-16",
    headline: {
      ko: "서버 연결에 인증이 생겼습니다.",
      en: "Server connections now use authentication.",
      zh: "服务器连接新增了身份验证。",
    },
    items: [
      {
        icon: "shield",
        title: {
          ko: "API 키로 서버에 인증합니다",
          en: "Authenticating to the server with an API key",
          zh: "使用 API 密钥向服务器验证身份",
        },
        body: {
          ko: "서버에 보내는 요청마다 키를 함께 보냅니다. 키는 윈도우 자격 증명 저장소에 보관합니다.",
          en: "Every request to the server carries the key. The key is kept in the Windows credential store.",
          zh: "每次向服务器发送请求时都会附带密钥。密钥保存在 Windows 凭据存储中。",
        },
      },
      {
        icon: "settings",
        title: {
          ko: "키가 없으면 시작할 때 물어봅니다",
          en: "Asks for the key at startup if there is none",
          zh: "没有密钥时会在启动时询问",
        },
        body: {
          ko: "키가 저장돼 있지 않으면 앱을 켤 때 입력 창이 뜹니다.",
          en: "If no key is saved, an input window appears when the app starts.",
          zh: "如果没有保存密钥，启动应用时会弹出输入窗口。",
        },
      },
    ],
  },
  {
    version: "1.1.14.0",
    date: "2026-07-16",
    headline: {
      ko: "장치 오류를 화면에서 바로 봅니다.",
      en: "See device errors right on screen.",
      zh: "在界面上直接查看设备错误。",
    },
    items: [
      {
        icon: "error",
        title: {
          ko: "오류 상태 표시",
          en: "Error status display",
          zh: "显示错误状态",
        },
        body: {
          ko: "장치에 오류가 있으면 대시보드와 장치 상세 화면에 함께 표시합니다.",
          en: "If a device has an error, it is shown on both the dashboard and the device details screen.",
          zh: "设备出现错误时，会同时在仪表板和设备详情界面中显示。",
        },
      },
      {
        icon: "settings",
        title: {
          ko: "오류 해제 버튼",
          en: "Clear error button",
          zh: "清除错误按钮",
        },
        body: {
          ko: "장치 상세 화면에서 오류 상태를 지울 수 있습니다.",
          en: "The error state can be cleared from the device details screen.",
          zh: "可以在设备详情界面中清除错误状态。",
        },
      },
      {
        icon: "power",
        title: {
          ko: "Power 탭 한글 표기",
          en: "Korean labels on the Power tab",
          zh: "Power 选项卡改用韩文标注",
        },
        body: {
          ko: "전원 탭의 영문 라벨을 한글로 바꿨습니다.",
          en: "The English labels on the Power tab were changed to Korean.",
          zh: "将电源选项卡上的英文标签改为了韩文。",
        },
      },
    ],
  },
  {
    version: "1.1.11.0",
    date: "2026-06-18",
    headline: {
      ko: "모션을 반복 재생할 수 있습니다.",
      en: "Motions can be played on repeat.",
      zh: "可以循环播放动作。",
    },
    items: [
      {
        icon: "repeat",
        title: {
          ko: "반복 재생",
          en: "Repeat playback",
          zh: "循环播放",
        },
        body: {
          ko: "장치 상세 화면에서 모션을 반복 재생합니다.",
          en: "Play a motion on repeat from the device details screen.",
          zh: "在设备详情界面中循环播放动作。",
        },
      },
      {
        icon: "cloud",
        title: {
          ko: "운영시간을 서버에 저장",
          en: "Operating hours saved on the server",
          zh: "将运营时间保存到服务器",
        },
        body: {
          ko: "장치별 운영시간 일정을 서버에 올려 둡니다.",
          en: "Each device's operating-hours schedule is uploaded to the server.",
          zh: "将各设备的运营时间日程上传到服务器。",
        },
      },
      {
        icon: "sync",
        title: {
          ko: "주기 확인을 한 곳에서",
          en: "Periodic checks in one place",
          zh: "周期性检查集中到一处",
        },
        body: {
          ko: "장치 상태를 주기적으로 묻는 동작이 화면마다 따로 돌던 것을 한 곳으로 모았습니다.",
          en: "Periodic device status polling, which used to run separately on each screen, has been consolidated in one place.",
          zh: "原先在各个界面分别运行的设备状态定期查询，现已集中到一处。",
        },
      },
    ],
  },
  {
    version: "1.1.10.0",
    date: "2026-05-20",
    headline: {
      ko: "운영시간 관리 화면이 정리됐습니다.",
      en: "The operating-hours screen has been tidied up.",
      zh: "运营时间管理界面已整理。",
    },
    items: [
      {
        icon: "clock",
        title: {
          ko: "운영시간 전송 형식 변경",
          en: "New operating-hours transfer format",
          zh: "运营时间传输格式变更",
        },
        body: {
          ko: "장치에 보내는 운영시간 데이터 구조를 새 형식으로 바꿨습니다.",
          en: "The structure of the operating-hours data sent to devices was changed to a new format.",
          zh: "发送给设备的运营时间数据结构已改为新格式。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "일정과 휴일 화면 정리",
          en: "Schedule and holiday screens tidied",
          zh: "整理日程与假日界面",
        },
        body: {
          ko: "일정 표시, 휴일 항목, 장치 동작 버튼의 배치를 다시 잡았습니다.",
          en: "The schedule display, holiday entries and device action buttons were rearranged.",
          zh: "重新调整了日程显示、假日项目和设备操作按钮的布局。",
        },
      },
      {
        icon: "sync",
        title: {
          ko: "서버 값과 비교",
          en: "Compare with server values",
          zh: "与服务器值比较",
        },
        body: {
          ko: "장치에 들어 있는 값과 서버 값의 차이를 화면에서 견줘 볼 수 있습니다.",
          en: "You can see on screen how the values stored on the device differ from the server values.",
          zh: "可以在界面上对比设备中的值与服务器值的差异。",
        },
      },
    ],
  },
  {
    version: "1.1.9.2",
    date: "2026-05-18",
    headline: {
      ko: "화면 테마를 고를 수 있습니다.",
      en: "You can choose the screen theme.",
      zh: "可以选择界面主题。",
    },
    items: [
      {
        icon: "theme",
        title: {
          ko: "밝게 / 어둡게 / 시스템 설정",
          en: "Light / Dark / System setting",
          zh: "浅色 / 深色 / 系统设置",
        },
        body: {
          ko: "설정에서 세 가지 중 고릅니다.",
          en: "Pick one of the three in Settings.",
          zh: "在设置中三选一。",
        },
      },
      {
        icon: "settings",
        title: {
          ko: "변경 후 재시작 안내",
          en: "Restart notice after a change",
          zh: "更改后的重启提示",
        },
        body: {
          ko: "테마를 바꾸면 다시 시작해야 완전히 적용된다고 알려 줍니다.",
          en: "After you change the theme, the app tells you a restart is needed for it to fully apply.",
          zh: "更改主题后，会提示需要重新启动才能完全生效。",
        },
      },
    ],
  },
  {
    version: "1.1.9.1",
    date: "2026-05-18",
    headline: {
      ko: "시리얼 모니터가 훨씬 쓸 만해졌습니다.",
      en: "The serial monitor is much more usable.",
      zh: "串口监视器变得好用多了。",
    },
    items: [
      {
        icon: "view",
        title: {
          ko: "상태 표시줄",
          en: "Status bar",
          zh: "状态栏",
        },
        body: {
          ko: "보낸 양, 받은 양, 합계, 실시간 수신 여부를 아래쪽에 표시합니다.",
          en: "The bottom of the window shows the amount sent, the amount received, the total and whether data is coming in live.",
          zh: "在底部显示发送量、接收量、合计以及是否正在实时接收。",
        },
      },
      {
        icon: "filter",
        title: {
          ko: "방향과 장치로 걸러 보기",
          en: "Filter by direction and device",
          zh: "按方向和设备筛选",
        },
        body: {
          ko: "보낸 것만, 받은 것만, 또는 특정 장치 번호만 골라 볼 수 있습니다.",
          en: "You can show only what was sent, only what was received, or only a specific device number.",
          zh: "可以只查看发送的、接收的，或特定设备编号的内容。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "시각과 방향, 바이트 수 열 추가",
          en: "New time, direction and byte-count columns",
          zh: "新增时间、方向和字节数列",
        },
        body: {
          ko: "각 줄에 시각, 방향 화살표, 바이트 수를 함께 보여 줍니다.",
          en: "Each line shows its time, a direction arrow and the byte count.",
          zh: "每行同时显示时间、方向箭头和字节数。",
        },
      },
    ],
  },
  {
    version: "1.1.9.0",
    date: "2026-05-15",
    headline: {
      ko: "전원 릴레이를 직접 제어합니다.",
      en: "Control the power relays directly.",
      zh: "直接控制电源继电器。",
    },
    items: [
      {
        icon: "power",
        title: {
          ko: "Power 탭에서 릴레이 제어",
          en: "Relay control on the Power tab",
          zh: "在 Power 选项卡中控制继电器",
        },
        body: {
          ko: "흩어져 있던 릴레이 버튼을 전원 탭으로 모았습니다.",
          en: "The relay buttons that were scattered around are now gathered on the Power tab.",
          zh: "将分散各处的继电器按钮集中到了电源选项卡。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "대시보드 카드 정리",
          en: "Dashboard cards tidied",
          zh: "整理仪表板卡片",
        },
        body: {
          ko: "장치 상태를 더 뚜렷하게 보여 주고, 카드에 마우스를 올리면 제어 버튼이 나옵니다.",
          en: "Device status is shown more clearly, and hovering over a card brings up the control buttons.",
          zh: "更清晰地显示设备状态，鼠标悬停在卡片上时会出现控制按钮。",
        },
      },
    ],
  },
  {
    version: "1.1.8.0",
    date: "2026-05-13",
    headline: {
      ko: "연결이 자동으로 이어집니다.",
      en: "Connections resume automatically.",
      zh: "连接会自动恢复。",
    },
    items: [
      {
        icon: "plug",
        title: {
          ko: "이전 포트에 자동 연결",
          en: "Auto-connect to the previous port",
          zh: "自动连接到上次的端口",
        },
        body: {
          ko: "마지막으로 쓰던 포트에 자동으로 붙고, 없으면 장치를 찾아봅니다.",
          en: "The app automatically connects to the last port it used, and looks for devices if that port isn't available.",
          zh: "自动连接到上次使用的端口，该端口不可用时会查找设备。",
        },
      },
      {
        icon: "cloud",
        title: {
          ko: "전원 상태를 실시간으로 받습니다",
          en: "Live power status",
          zh: "实时接收电源状态",
        },
        body: {
          ko: "서버가 전원 상태 변화를 바로 알려 줍니다. 앱이 주기적으로 묻지 않아도 됩니다.",
          en: "The server reports power status changes right away. The app doesn't have to ask periodically.",
          zh: "服务器会立即通知电源状态的变化。应用无需定期查询。",
        },
      },
      {
        icon: "settings",
        title: {
          ko: "설정 파일 저장과 열기",
          en: "Saving and opening the settings file",
          zh: "保存和打开设置文件",
        },
        body: {
          ko: "설정을 파일로 저장하고, 설정 창에서 그 파일을 바로 열 수 있습니다.",
          en: "Settings are saved to a file, and that file can be opened straight from the settings window.",
          zh: "将设置保存为文件，并可在设置窗口中直接打开该文件。",
        },
      },
    ],
  },
  {
    version: "1.1.7.2",
    date: "2026-05-12",
    headline: {
      ko: "저장 경로와 자동 스크롤을 고쳤습니다.",
      en: "Fixed the save path and auto-scroll.",
      zh: "修复了保存路径和自动滚动。",
    },
    items: [
      {
        icon: "settings",
        title: {
          ko: "서버 설정이 제자리에 저장됩니다",
          en: "Server settings are saved in the right place",
          zh: "服务器设置保存到正确位置",
        },
        body: {
          ko: "서버 설정 파일이 엉뚱한 경로에 저장되던 문제를 고쳤습니다.",
          en: "Fixed server settings files being saved to the wrong path.",
          zh: "修复了服务器设置文件被保存到错误路径的问题。",
        },
      },
      {
        icon: "view",
        title: {
          ko: "시리얼 모니터 자동 스크롤",
          en: "Serial monitor auto-scroll",
          zh: "串口监视器自动滚动",
        },
        body: {
          ko: "새 내용이 들어오면 화면이 따라 내려갑니다.",
          en: "The view scrolls down to follow new content as it arrives.",
          zh: "有新内容进来时，画面会自动向下滚动。",
        },
      },
    ],
  },
  {
    version: "1.1.7.1",
    date: "2026-05-12",
    headline: {
      ko: "서버 적용 버튼 위치를 고쳤습니다.",
      en: "Fixed the position of the server apply button.",
      zh: "修正了服务器应用按钮的位置。",
    },
    items: [
      {
        icon: "edit",
        title: {
          ko: "적용 버튼 배치 개선",
          en: "Better apply button placement",
          zh: "改进应用按钮布局",
        },
        body: {
          ko: "서버 값을 적용하는 버튼이 눈에 띄는 자리로 옮겨졌습니다.",
          en: "The button that applies server values moved to a more visible spot.",
          zh: "应用服务器值的按钮移到了更显眼的位置。",
        },
      },
    ],
  },
  {
    version: "1.1.7.0",
    date: "2026-05-12",
    headline: {
      ko: "백엔드 설정과 서버 모니터가 들어왔습니다.",
      en: "Added backend settings and the server monitor.",
      zh: "新增后端设置和服务器监视器。",
    },
    items: [
      {
        icon: "settings",
        title: {
          ko: "백엔드 설정 화면 개편",
          en: "Backend settings screen overhaul",
          zh: "后端设置界面改版",
        },
        body: {
          ko: "서버 접속 정보를 한 화면에서 관리합니다. 잠긴 항목이 무엇인지 표시합니다.",
          en: "Server connection details are managed on one screen, which shows which items are locked.",
          zh: "在一个界面中管理服务器连接信息，并显示哪些项目已锁定。",
        },
      },
      {
        icon: "cloud",
        title: {
          ko: "서버 트래픽 표시기와 모니터",
          en: "Server traffic indicator and monitor",
          zh: "服务器流量指示器与监视器",
        },
        body: {
          ko: "서버와 주고받는 상황을 표시기로 보여 주고, 모니터 화면에서 자세히 볼 수 있습니다.",
          en: "An indicator shows the traffic to and from the server, and the monitor screen shows it in detail.",
          zh: "用指示器显示与服务器之间的通信情况，并可在监视器界面中查看详情。",
        },
      },
      {
        icon: "edit",
        title: {
          ko: "오브제 매핑 편집",
          en: "Object mapping editing",
          zh: "编辑对象映射",
        },
        body: {
          ko: "장치와 서버 오브제의 연결을 화면에서 고칠 수 있습니다.",
          en: "The links between devices and server objects can be edited on screen.",
          zh: "可以在界面上修改设备与服务器对象之间的关联。",
        },
      },
      {
        icon: "file",
        title: {
          ko: "로컬 설정 파일 열기",
          en: "Open the local settings file",
          zh: "打开本地设置文件",
        },
        body: {
          ko: "설정 파일이 있는 자리를 버튼 하나로 엽니다.",
          en: "One button opens the folder where the settings file is.",
          zh: "一个按钮即可打开设置文件所在位置。",
        },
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

/**
 * Whether `current` is a later version than `previous`, comparing dot-separated numeric parts
 * (a missing part counts as 0, a pre-release suffix such as `-beta` is ignored).
 */
export function isNewerVersion(current: string, previous: string): boolean {
  const parts = (version: string) => version.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const a = parts(current);
  const b = parts(previous);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) {
      return diff > 0;
    }
  }
  return false;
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
