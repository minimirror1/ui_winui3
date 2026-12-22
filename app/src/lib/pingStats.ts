/**
 * The status-poll PING success rate as text: `"98.5"`, `"100"` only when every PING was answered,
 * `null` before the first one. Rounds down, so a lost PING never reads as 100.
 */
export function pingSuccessRate(ok: number, total: number): string | null {
  if (total <= 0) return null;
  if (ok >= total) return "100";
  return (Math.floor((ok * 1000) / total) / 10).toFixed(1);
}
