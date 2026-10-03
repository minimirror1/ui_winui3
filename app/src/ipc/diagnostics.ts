import { invoke } from "@tauri-apps/api/core";
import type { PacketDecodeDto } from "./PacketDecodeDto";
import type { SerialTrafficBatch } from "./SerialTrafficBatch";
import type { SerialTrafficCountsDto } from "./SerialTrafficCountsDto";
import type { TrafficDirectionDto } from "./TrafficDirectionDto";

/** All `invoke()` calls live under `src/ipc/*` — never call `invoke` directly from UI code. */

/** `ISerialTrafficTap.GetSnapshot` — the ring buffer the monitor starts from. */
export function trafficSerialSnapshot(): Promise<SerialTrafficBatch> {
  return invoke<SerialTrafficBatch>("traffic_serial_snapshot");
}

export function trafficSerialCounts(): Promise<SerialTrafficCountsDto> {
  return invoke<SerialTrafficCountsDto>("traffic_serial_counts");
}

export function trafficSerialClear(): Promise<void> {
  return invoke<void>("traffic_serial_clear");
}

/** `ISerialTrafficTap.ClearCounts` — returns the zeroed counts so the status bar needs no refetch. */
export function trafficSerialClearCounts(): Promise<SerialTrafficCountsDto> {
  return invoke<SerialTrafficCountsDto>("traffic_serial_clear_counts");
}

export function trafficComRawSnapshot(): Promise<SerialTrafficBatch> {
  return invoke<SerialTrafficBatch>("traffic_comraw_snapshot");
}

/** `IComRawTrafficTap.IsCaptureEnabled` — off by default, off again when the page unmounts. */
export function trafficComRawSetCapture(enabled: boolean): Promise<void> {
  return invoke<void>("traffic_comraw_set_capture", { enabled });
}

export function trafficComRawClear(): Promise<void> {
  return invoke<void>("traffic_comraw_clear");
}

/** Appends one line to the serial tap — the seam `acc-xbee` will record through. */
export function trafficRecord(direction: TrafficDirectionDto, line: string): Promise<void> {
  return invoke<void>("traffic_record", { direction, line });
}

/** Synthetic traffic from `VirtualDeviceManager`, for driving the monitor with no hardware. */
export function trafficDemoSetEnabled(enabled: boolean): Promise<void> {
  return invoke<void>("traffic_demo_set_enabled", { enabled });
}

/** `BinaryPacketDecoder.DecodeHex` — the Packets tab's detail pane. Never rejects on bad hex. */
export function decodePacketHex(hex: string): Promise<PacketDecodeDto> {
  return invoke<PacketDecodeDto>("decode_packet_hex", { hex });
}

/** `BuildPacketExport` — one decode for the whole exported list, not one per row. */
export function decodePacketsHex(hex: string[]): Promise<PacketDecodeDto[]> {
  return invoke<PacketDecodeDto[]>("decode_packets_hex", { hex });
}

/** Writes the formatted log to a path the user already picked with `tauri-plugin-dialog`. */
export function trafficExportLog(path: string, content: string): Promise<void> {
  return invoke<void>("traffic_export_log", { path, content });
}
