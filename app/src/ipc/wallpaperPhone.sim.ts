import type {
  Elevation,
  ElevationResult,
  UploadSession,
  WallpaperPhoneSettings,
  WallpaperPhoneStatus,
  WifiStatus,
} from "./wallpaperPhone";

/*
 * A pretend Windows PC for the dev server only, so that the phone panel can be looked at in a browser. Put the state
 * before the hash: `/?wallpaperSim=active#/setup/wallpaper`. The buttons work from there. Values:
 * - `firewall` (default): no allow rule yet, and the next UAC prompt is accepted
 * - `cancelled` / `blocked`: the same, but every prompt ends that way
 * - `active`: allowed, so the upload opens by itself
 * - `locked` / `wired`: allowed, but the Wi‑Fi password still has to be read / typed in
 */

/** A 33×33 QR code as hexadecimal rows, made with the app's own encoder (`acc-wallpaper/src/qr.rs`). */
const UPLOAD_URL = "http://192.168.0.23:48123/u/k7Qx3mZpB2nV8sLrT4wYcA";
const UPLOAD_QR =
  "1fd52977f 104a1b541 174691d5d 17564d75d 175ecfc5d 105616141 1fd55557f 1578c00 11778e8f9 696b130e 57228bca 1c394ee43 19d5e5c5b 139292e68 d79da222 f888ffb0 3e52cade 1f3ea970c 197065288 1b13a2940 1f77d37fa 1113c7402 36f61f6e 41338cb1 196ade9fb 12b1914 1fd6e8d5a 1048ceb1a 175e27dfb 1744528d4 1743512f8 10424ed60 1fd1aebd5";
/** `WIFI:T:WPA;S:Store-WiFi;P:store-demo-1234;;` */
const WIFI_QR =
  "1fd97547f 104745d41 174a20f5d 174d3635d 175e91f5d 1054fa041 1fd55557f 317e00 fea2a631 13227ff83 dc6698bc 19b61ffbc 1c4d30134 cabd4e40 84e75cb2 1915968ef 1cdb1b69a 1eb2998ae 86c090e2 1f1b01b8f 1749d3395 1c04de646 10f44941a 13be8ec1f 136a2a5f9 139ef13 1fdd3d35c 105829d16 1752591f9 175986f8d 175ee8104 105b6d8bc 1fc570732";
const QR_SIZE = 33;
const WIFI_PASSWORD = "store-demo-1234";

function svg(rows: string): string {
  const path = rows
    .split(" ")
    .flatMap((row, y) =>
      [...parseInt(row, 16).toString(2).padStart(QR_SIZE, "0")].map((bit, x) => (bit === "1" ? `M${x + 4} ${y + 4}h1v1h-1z` : "")),
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 41 41" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h41v41H0z"/><path d="${path}"/></svg>`;
}

const scenario = new URLSearchParams(window.location.search).get("wallpaperSim") ?? "firewall";

const readyWifi = (source: "saved" | "session", ssid = "Store-WiFi", manual = false): WifiStatus => ({
  state: "ready",
  ssid,
  security: "wpa2",
  source,
  manual,
  stale: false,
  svg: svg(WIFI_QR),
});
const lockedWifi: WifiStatus = scenario === "wired" ? { state: "wired" } : { state: "locked", ssid: "Store-WiFi" };

let status: WallpaperPhoneStatus = {
  supported: true,
  firewall: { state: ["firewall", "cancelled", "blocked"].includes(scenario) ? "missing" : "allowed" },
  firewallCommand:
    "New-NetFirewallRule -DisplayName 'Animatronics Control Center - Wallpaper Upload' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 48123 -RemoteAddress LocalSubnet -Profile Any",
  port: 48123,
  adapters: [
    { name: "Ethernet", kind: "ethernet", address: "192.168.0.23" },
    { name: "Wi-Fi", kind: "wifi", address: "192.168.0.41" },
  ],
  adapter: "Ethernet",
  wifi: scenario === "locked" || scenario === "wired" ? lockedWifi : readyWifi("saved"),
  saveWifiPassword: true,
  session: null,
};

function open(): UploadSession {
  const now = Date.now();
  const address = status.adapters.find(({ name }) => name === status.adapter)?.address ?? "";
  return {
    url: UPLOAD_URL.replace("192.168.0.23:48123", `${address}:${status.port}`),
    qrSvg: svg(UPLOAD_QR),
    startedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 600_000).toISOString(),
    phase: { kind: "waiting" },
  };
}

function elevate(task: "firewall" | "wifi"): Elevation {
  const result: ElevationResult = { kind: scenario === "cancelled" || scenario === "blocked" ? scenario : "done" };
  if (result.kind === "done") {
    const wifi = status.wifi.state === "locked" ? readyWifi(status.saveWifiPassword ? "saved" : "session") : status.wifi;
    status = { ...status, wifi, ...(task === "firewall" && { firewall: { state: "allowed" } }) };
  }
  return { result, status };
}

/** Answers a `wallpaper_phone_*` command. */
export async function simulate(command: string, args: Record<string, unknown> = {}): Promise<unknown> {
  switch (command) {
    case "wallpaper_phone_session":
      return status.session;
    case "wallpaper_phone_start":
      if (args.restart || !status.session) {
        status = { ...status, session: open() };
      }
      return status;
    case "wallpaper_phone_stop":
      status = { ...status, session: null };
      return status;
    case "wallpaper_phone_allow_firewall":
    case "wallpaper_phone_read_wifi":
      // As long as a UAC prompt takes at the very least.
      await new Promise((resolve) => setTimeout(resolve, 800));
      return elevate(command === "wallpaper_phone_read_wifi" ? "wifi" : "firewall");
    case "wallpaper_phone_enter_wifi":
      status = { ...status, wifi: readyWifi(status.saveWifiPassword ? "saved" : "session", String(args.ssid), true) };
      return status;
    case "wallpaper_phone_reveal_wifi":
      return WIFI_PASSWORD;
    case "wallpaper_phone_forget_wifi":
      status = { ...status, wifi: lockedWifi };
      return status;
    case "wallpaper_phone_change_settings": {
      const change = args.change as WallpaperPhoneSettings;
      const moved = change.port !== undefined || change.adapter !== undefined;
      status = {
        ...status,
        ...change,
        ...(moved && { session: null }),
        ...(change.port !== undefined && { firewall: { state: "stale", reason: "port" } }),
        ...(change.saveWifiPassword === false && { wifi: lockedWifi }),
      };
      return status;
    }
    default:
      return status;
  }
}
