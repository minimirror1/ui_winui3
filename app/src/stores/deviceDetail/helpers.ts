import type { PowerAction } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";

export function toMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** `IsRelayOn => SelectedDevice?.PowerStatus == "ON"`. */
export function isRelayOn(device: DeviceDto | null): boolean {
  return device?.powerStatus === "ON";
}

/**
 * `CanSetPowerOn() => IsRelayUnlocked && !IsRelayOn` and `CanSetPowerOff()`, its mirror.
 *
 * One implementation for both the disabled state of the Power tab's buttons and the store
 * action's own check, so the two cannot drift apart.
 */
export function canSetPower(
  isRelayUnlocked: boolean,
  device: DeviceDto | null,
  action: PowerAction,
): boolean {
  return isRelayUnlocked && (action === "On" ? !isRelayOn(device) : isRelayOn(device));
}

/**
 * Bumped by `reset()`, which the page runs whenever it leaves a device (◀/▶ or navigating
 * away). Every async action captures it before its IPC call and drops the result if it moved:
 * a late answer from the previous device must not land in the next device's state. Module-level
 * so every slice shares it; there is one store, and nothing renders it.
 */
let generation = 0;

/** Moves to the next device's generation — only `reset()` calls this. */
export function nextGeneration(): void {
  generation += 1;
}

/** `true` while the generation captured at the call is still the current one. */
export function capture(): () => boolean {
  const captured = generation;
  return () => captured === generation;
}
