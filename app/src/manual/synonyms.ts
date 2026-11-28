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
  ["업데이트", "update", "업뎃"],
  ["시간대", "time zone", "timezone", "표준시간대"],
  ["국가", "나라", "country"],
];

/**
 * Query variants for search: for every synonym-group member found in the (already folded) query,
 * one variant with that member replaced by each other member of its group. Single-word members
 * must match a whole query word (so e.g. "키" doesn't match inside unrelated "쿠키"); multi-word
 * members ("연결 안 됨") match as a substring, since the query may not be identically spaced.
 */
export function synonymVariants(foldedQuery: string): string[] {
  const words = foldedQuery.split(/\s+/).filter(Boolean);
  const variants = new Set<string>();

  for (const group of SYNONYM_GROUPS) {
    const members = group.map((entry) => entry.toLowerCase());
    for (const member of members) {
      const replacements = members.filter((other) => other !== member);
      if (member.includes(" ")) {
        if (foldedQuery.includes(member)) {
          replacements.forEach((other) => variants.add(foldedQuery.replace(member, other)));
        }
        continue;
      }
      words.forEach((word, index) => {
        if (word === member) {
          replacements.forEach((other) =>
            variants.add([...words.slice(0, index), other, ...words.slice(index + 1)].join(" ")),
          );
        }
      });
    }
  }

  variants.delete(words.join(" "));
  return [...variants];
}
