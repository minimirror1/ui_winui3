/**
 * Port of the Power tab's 4-cell metrics grid (`DeviceDetailPage.xaml:577-627`).
 *
 * **Hidden, not rendered.** No command in the binary protocol reports voltage/current/power/cycle
 * counts (`acc_protocol::BinaryCommand` has nothing to ask), so there is nothing to bind — not even
 * a `—` placeholder. `PowerTab.tsx` still renders `<Metrics />`; the four-cell markup is restorable
 * from git history once a command exists to back it.
 */
export function Metrics() {
  return null;
}
