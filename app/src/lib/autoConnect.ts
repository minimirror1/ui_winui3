import type { LinkKind } from "@/stores/connectionStore";

export interface AutoConnectPolicyInput {
  autoConnectEnabled: boolean;
  virtualMode: boolean;
  lastComPort: string;
  /** What was on `lastComPort`; the settings omit it for files older than the direct cable. */
  lastLinkKind?: LinkKind;
  availablePorts: string[];
  /**
   * Whether `lastComPort` is a custom device path that exists on disk right now (from
   * `serial_port_path_exists`) — the fallback for a path like `/tmp/ttyVD-gui` that `availablePorts`
   * never enumerates because it is a symlink to a pty, not a real COM/tty device. Always `false`
   * on Windows, where `serial_port_path_exists` itself refuses to check.
   */
  customPathExists: boolean;
}

export interface AutoConnectPolicyResult {
  port: string;
  /** To be passed on to `connect()`: a direct cable must not be reopened as an XBee. */
  linkKind: LinkKind;
}

/**
 * Port of `SettingsViewModel.StartLastPortAutoConnectIfEnabled`'s guard chain (~486-500): toggle
 * on, not virtual mode, a non-blank last port, and that port still present among the ports
 * currently enumerated. The returned `port` preserves `availablePorts`' casing for the match
 * (`AvailablePortOptions[i].PortName`), not `lastComPort`'s — WinUI resolves
 * `Equals(..., OrdinalIgnoreCase)` and then assigns `SelectedPort` from the matched option.
 *
 * Extended beyond the WinUI original for a case it never had: a custom absolute device path
 * (`/dev/...`, `/tmp/...`) that the OS never enumerates at all. Windows COM port names never look
 * like that, so checking the path shape alone is enough to leave Windows on the enumerated-list-only
 * behavior above without a separate platform check here.
 */
export function resolveAutoConnectPort({
  autoConnectEnabled,
  virtualMode,
  lastComPort,
  lastLinkKind: linkKind = "xbee",
  availablePorts,
  customPathExists,
}: AutoConnectPolicyInput): AutoConnectPolicyResult | null {
  if (!autoConnectEnabled || virtualMode || !lastComPort.trim()) {
    return null;
  }

  const match = availablePorts.find(
    (port) => port.toLowerCase() === lastComPort.toLowerCase(),
  );
  if (match) {
    return { port: match, linkKind };
  }

  if (customPathExists && isCustomSerialPortPath(lastComPort)) {
    return { port: lastComPort, linkKind };
  }

  return null;
}

function isCustomSerialPortPath(port: string): boolean {
  return port.startsWith("/");
}
