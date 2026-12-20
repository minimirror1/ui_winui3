import type { SessionPhase, UploadSession, WallpaperPhoneStatus, WifiStatus } from "@/ipc/wallpaperPhone";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';

export const readyWifi: Extract<WifiStatus, { state: "ready" }> = {
  state: "ready",
  ssid: "Store-WiFi",
  security: "wpa2",
  source: "saved",
  manual: false,
  stale: false,
  svg: SVG,
};

export const phoneSession = (phase: SessionPhase = { kind: "waiting" }, startedAt = Date.now()): UploadSession => ({
  url: "http://192.168.0.23:48123/u/k7Qx3mZpB2nV8sLrT4wYcA",
  qrSvg: SVG,
  startedAt: new Date(startedAt).toISOString(),
  expiresAt: new Date(startedAt + 600_000).toISOString(),
  phase,
});

/** Firewall open, password saved, no session yet. */
export const phoneStatus = (patch: Partial<WallpaperPhoneStatus> = {}): WallpaperPhoneStatus => ({
  supported: true,
  firewall: { state: "allowed" },
  firewallCommand: "New-NetFirewallRule -LocalPort 48123",
  port: 48123,
  adapters: [
    { name: "Ethernet", kind: "ethernet", address: "192.168.0.23" },
    { name: "Wi-Fi 2", kind: "wifi", address: "192.168.0.41" },
  ],
  adapter: "Ethernet",
  wifi: readyWifi,
  saveWifiPassword: true,
  session: null,
  ...patch,
});
