import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeWithToast } from "./invoke";
import type { SerialConnectionStatus } from "./SerialConnectionStatus";
import type { SerialConnectRequest } from "./SerialConnectRequest";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function listSerialPorts(): Promise<string[]> {
  return invoke<string[]>("list_serial_ports");
}

/** The USB description of each port that has one, by port name. */
export function serialPortDescriptions(): Promise<Record<string, string>> {
  return invoke<Record<string, string>>("serial_port_descriptions");
}

/**
 * Silent: every caller goes through `connectionStore.connect`, whose failure is shown inline by
 * `shell/ConnectErrorBlock.tsx` (cause + recovery buttons) — a toast on top would repeat it.
 */
export function serialConnect(request: SerialConnectRequest): Promise<SerialConnectionStatus> {
  return invoke<SerialConnectionStatus>("serial_connect", { request });
}

export function serialDisconnect(): Promise<SerialConnectionStatus> {
  return invokeWithToast<SerialConnectionStatus>("serial_disconnect");
}

export function serialStatus(): Promise<SerialConnectionStatus> {
  return invoke<SerialConnectionStatus>("serial_status");
}

/** `false` on Windows and for any non-absolute path — see `serial_port_path_exists` in Rust. */
export function serialPortPathExists(path: string): Promise<boolean> {
  return invoke<boolean>("serial_port_path_exists", { path });
}
