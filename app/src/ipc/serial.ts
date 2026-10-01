import { invoke } from "@tauri-apps/api/core";
import type { SerialConnectionStatus } from "./SerialConnectionStatus";
import type { SerialConnectRequest } from "./SerialConnectRequest";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */
export function listSerialPorts(): Promise<string[]> {
  return invoke<string[]>("list_serial_ports");
}

export function serialConnect(request: SerialConnectRequest): Promise<SerialConnectionStatus> {
  return invoke<SerialConnectionStatus>("serial_connect", { request });
}

export function serialDisconnect(): Promise<SerialConnectionStatus> {
  return invoke<SerialConnectionStatus>("serial_disconnect");
}

export function serialStatus(): Promise<SerialConnectionStatus> {
  return invoke<SerialConnectionStatus>("serial_status");
}
