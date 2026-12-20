import { beforeEach, describe, expect, it, vi } from "vitest";
import * as ipc from "@/ipc/wallpaperPhone";
import { phoneSession, phoneStatus } from "@/test/wallpaperPhoneFixtures";
import { useWallpaperPhoneStore } from "./wallpaperPhoneStore";

vi.mock("@/ipc/wallpaperPhone");
const phone = vi.mocked(ipc);
const store = () => useWallpaperPhoneStore.getState();
const initial = store();

const open = phoneStatus({ session: phoneSession() });
const missing = phoneStatus({ firewall: { state: "missing" } });

beforeEach(() => {
  vi.resetAllMocks();
  useWallpaperPhoneStore.setState(initial, true);
  phone.getPhoneStatus.mockResolvedValue(phoneStatus());
  phone.startPhoneUpload.mockResolvedValue(open);
});

describe("check", () => {
  it("never opens the upload server before the firewall lets phones in", async () => {
    const closed: ipc.FirewallStatus[] = [
      { state: "missing" },
      { state: "blocked", rules: ["x"] },
      { state: "stale", reason: "path" },
      { state: "unknown", detail: "COM" },
    ];
    for (const firewall of closed) {
      phone.getPhoneStatus.mockResolvedValue(phoneStatus({ firewall }));
      await store().check();
      expect(store().status?.firewall).toEqual(firewall);
    }
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();
  });

  it.each(["allowed", "off"] as const)("opens it, keeping a live session, when the firewall is %s", async (state) => {
    phone.getPhoneStatus.mockResolvedValue(phoneStatus({ firewall: { state } }));
    await store().check();
    expect(phone.startPhoneUpload.mock.calls).toEqual([[false]]);
    expect(store().status).toBe(open);
  });

  it("does not reopen an expired session by itself", async () => {
    phone.getPhoneStatus.mockResolvedValue(phoneStatus({ session: phoneSession({ kind: "expired" }) }));
    await store().check();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();
  });

  it("does not reopen what the user stopped, until they ask or come back", async () => {
    phone.stopPhoneUpload.mockResolvedValue(phoneStatus());
    await store().stop();
    await store().check();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();

    await store().restart();
    expect(phone.startPhoneUpload).toHaveBeenLastCalledWith(true);
    expect(store().stopped).toBe(false);

    await store().stop();
    store().leave();
    await store().check();
    expect(phone.startPhoneUpload).toHaveBeenLastCalledWith(false);
  });

  it("checks the firewall again before a new QR", async () => {
    phone.getPhoneStatus.mockResolvedValue(missing);
    await store().restart();
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();
    expect(store().status).toBe(missing);
  });

  it("words known failures, and forgets the error once a later check succeeds", async () => {
    phone.startPhoneUpload.mockRejectedValueOnce("WALLPAPER_PORT_IN_USE: port 48123 is used by another program");
    await store().check();
    expect(store().error).toEqual({ messageKey: "Wallpaper_Net_PortInUse", detail: "WALLPAPER_PORT_IN_USE: port 48123 is used by another program" });
    expect(store().busy).toBeNull();

    await store().check();
    expect(store().error).toBeNull();
  });
});

describe("UAC prompts", () => {
  it("opens the server right after the firewall was allowed", async () => {
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "done" }, status: phoneStatus() });
    await store().allowFirewall();
    expect(phone.startPhoneUpload).toHaveBeenCalledWith(false);
    expect(store().status?.session).not.toBeNull();
  });

  it("counts refusals in a row for the wording only, and forgets them on leaving", async () => {
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "cancelled" }, status: missing });
    await store().allowFirewall();
    await store().allowFirewall();
    expect(store().prompt).toEqual({ task: "firewall", result: { kind: "cancelled" }, refusals: 2 });
    expect(phone.startPhoneUpload).not.toHaveBeenCalled();

    store().leave();
    expect(store().prompt).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it("does not drop a click that brought the window to the front and so started a check", async () => {
    let finish!: (status: ipc.WallpaperPhoneStatus) => void;
    phone.getPhoneStatus.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "done" }, status: phoneStatus() });
    const check = store().check();
    const click = store().allowFirewall();
    expect(phone.allowPhoneFirewall).not.toHaveBeenCalled();

    finish(missing);
    await Promise.all([check, click]);
    expect(phone.allowPhoneFirewall).toHaveBeenCalledTimes(1);
  });

  it("asks once at a time", async () => {
    phone.allowPhoneFirewall.mockResolvedValue({ result: { kind: "cancelled" }, status: missing });
    await Promise.all([store().allowFirewall(), store().allowFirewall()]);
    expect(phone.allowPhoneFirewall).toHaveBeenCalledTimes(1);
  });
});

it("readSession only replaces the session", async () => {
  await store().check();
  const editing = phoneSession({ kind: "editing", count: 4 });
  phone.getPhoneSession.mockResolvedValue(editing);
  await store().readSession();
  expect(store().status).toEqual({ ...open, session: editing });
});

it("enterWifi reports whether Rust took the network", async () => {
  const wifi = { ssid: "Store", password: "short", hidden: false };
  phone.enterPhoneWifi.mockRejectedValueOnce("WALLPAPER_INVALID: the Wi-Fi name is …");
  expect(await store().enterWifi(wifi)).toBe(false);
  expect(store().error?.messageKey).toBe("Wallpaper_Wifi_Manual_Invalid");

  phone.enterPhoneWifi.mockResolvedValue(phoneStatus());
  expect(await store().enterWifi(wifi)).toBe(true);
});
