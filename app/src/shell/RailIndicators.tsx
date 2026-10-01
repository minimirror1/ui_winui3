/**
 * Serial / server connection indicators shown in the nav rail. Wired to real state in
 * Phase 5 once `connectionStore` and `backendStore` exist (see docs/architecture.md §4.2).
 */
export function RailIndicators() {
  return (
    <div className="flex flex-col gap-2 px-2 text-xs opacity-60">
      <span>Serial: —</span>
      <span>Server: —</span>
    </div>
  );
}
