export interface AutoConnectPolicyInput {
  autoConnectEnabled: boolean;
  virtualMode: boolean;
  lastComPort: string;
  availablePorts: string[];
}

export interface AutoConnectPolicyResult {
  port: string;
}

/**
 * Port of `SettingsViewModel.StartLastPortAutoConnectIfEnabled`'s guard chain (~486-500): toggle
 * on, not virtual mode, a non-blank last port, and that port still present among the ports
 * currently enumerated. The returned `port` preserves `availablePorts`' casing for the match
 * (`AvailablePortOptions[i].PortName`), not `lastComPort`'s — WinUI resolves
 * `Equals(..., OrdinalIgnoreCase)` and then assigns `SelectedPort` from the matched option.
 */
export function resolveAutoConnectPort({
  autoConnectEnabled,
  virtualMode,
  lastComPort,
  availablePorts,
}: AutoConnectPolicyInput): AutoConnectPolicyResult | null {
  if (!autoConnectEnabled || virtualMode || !lastComPort.trim()) {
    return null;
  }

  const match = availablePorts.find(
    (port) => port.toLowerCase() === lastComPort.toLowerCase(),
  );

  return match ? { port: match } : null;
}
