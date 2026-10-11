/** Synonym groups for manual search — querying any member expands the query with the rest. */
export const SYNONYM_GROUPS: string[][] = [
  ["연결 안 됨", "응답 없음", "끊김", "연결 끊김", "오프라인", "disconnected", "no response", "offline"],
  ["포트", "COM", "시리얼", "serial", "port", "tty", "com port", "컴포트", "씨리얼"],
  ["키", "API 키", "인증", "토큰", "api key", "auth", "token", "apikey", "x-api-key", "인증키"],
  ["릴레이", "relay", "전원", "power", "리레이"],
  ["모션", "motion", "재생", "play", "모션파일", "motion file", "playback"],
  ["펌웨어", "firmware", "fw"],
  ["매장", "store"],
  ["서버", "server", "백엔드", "backend"],
  ["운영시간", "operating hours", "스케줄", "schedule"],
  ["스캔", "검색", "scan", "장치 검색"],
  ["전체 정지", "stop all", "비상 정지", "estop", "e-stop", "e stop", "emergency stop", "긴급 정지"],
  ["매뉴얼", "manual", "도움말", "help"],
  ["현황", "dashboard", "overview", "대시보드"],
  ["설정", "settings", "setup"],
  ["진단", "diagnostics"],
  ["정지", "stop"],
];

/**
 * Appends every other member of a matched synonym group to the query. Single-word group entries
 * must match a whole query word (so e.g. "키" doesn't match inside unrelated "쿠키"); multi-word
 * entries ("연결 안 됨") match as a substring, since the query may not be identically spaced.
 */
export function expandQuery(query: string): string {
  const lowerQuery = query.toLowerCase();
  const queryWords = lowerQuery.split(/\s+/).filter(Boolean);
  const extra = new Set<string>();

  for (const group of SYNONYM_GROUPS) {
    const matched = group.some((entry) => {
      const lowerEntry = entry.toLowerCase();
      return lowerEntry.includes(" ") ? lowerQuery.includes(lowerEntry) : queryWords.includes(lowerEntry);
    });
    if (matched) {
      group.forEach((entry) => extra.add(entry));
    }
  }

  return extra.size === 0 ? query : `${query} ${[...extra].join(" ")}`;
}
