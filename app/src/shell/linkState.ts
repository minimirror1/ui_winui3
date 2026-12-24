import type { SerialConnectionStatus } from "@/ipc/SerialConnectionStatus";

export type BoardState = "checking" | "responding" | "silent";

/**
 * How the board on an open direct cable is doing, where "connected" only means the port is open.
 * `null` for anything else: not connected, virtual mode, or XBee.
 */
export function boardState(status: SerialConnectionStatus): BoardState | null {
  if (!status.connected || status.virtualMode || status.linkKind !== "direct") {
    return null;
  }
  if (status.boardResponding == null) {
    return "checking";
  }
  return status.boardResponding ? "responding" : "silent";
}

/** The port's name, followed by its USB description when it has one. */
export function portLabel(port: string, descriptions: Record<string, string>): string {
  return descriptions[port] ? `${port} — ${descriptions[port]}` : port;
}
