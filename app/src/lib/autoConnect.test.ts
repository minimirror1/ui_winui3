import { describe, expect, it } from "vitest";
import { resolveAutoConnectPort } from "./autoConnect";

/** Port of `SettingsViewModel.StartLastPortAutoConnectIfEnabled`'s guard-chain cases. */
describe("resolveAutoConnectPort", () => {
  const BASE = {
    autoConnectEnabled: true,
    virtualMode: false,
    lastComPort: "COM3",
    availablePorts: ["COM3", "COM4"],
    customPathExists: false,
  };

  it("resolves the last port when every guard passes", () => {
    expect(resolveAutoConnectPort(BASE)).toEqual({ port: "COM3", linkKind: "xbee" });
  });

  it("returns null when the toggle is disabled", () => {
    expect(resolveAutoConnectPort({ ...BASE, autoConnectEnabled: false })).toBeNull();
  });

  it("returns null in virtual mode", () => {
    expect(resolveAutoConnectPort({ ...BASE, virtualMode: true })).toBeNull();
  });

  it("returns null when the last port is empty", () => {
    expect(resolveAutoConnectPort({ ...BASE, lastComPort: "" })).toBeNull();
  });

  it("returns null when the last port is whitespace-only", () => {
    expect(resolveAutoConnectPort({ ...BASE, lastComPort: "   " })).toBeNull();
  });

  it("returns null when the last port is not in the available list", () => {
    expect(resolveAutoConnectPort({ ...BASE, lastComPort: "COM9" })).toBeNull();
  });

  it("matches case-insensitively and returns the available list's casing", () => {
    expect(
      resolveAutoConnectPort({ ...BASE, lastComPort: "com3", availablePorts: ["COM3", "COM4"] }),
    ).toEqual({ port: "COM3", linkKind: "xbee" });
  });

  it("returns null when the available port list is empty", () => {
    expect(resolveAutoConnectPort({ ...BASE, availablePorts: [] })).toBeNull();
  });

  it("falls back to a custom device path that exists on disk but is never enumerated", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        lastComPort: "/tmp/ttyVD-gui",
        availablePorts: [],
        customPathExists: true,
      }),
    ).toEqual({ port: "/tmp/ttyVD-gui", linkKind: "xbee" });
  });

  it("returns null for a custom device path that does not exist on disk", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        lastComPort: "/tmp/ttyVD-gui",
        availablePorts: [],
        customPathExists: false,
      }),
    ).toBeNull();
  });

  it("prefers the enumerated match over the custom path fallback", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        lastComPort: "COM3",
        availablePorts: ["COM3"],
        customPathExists: true,
      }),
    ).toEqual({ port: "COM3", linkKind: "xbee" });
  });

  it("returns null when a missing port is not shaped like a custom absolute path", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        lastComPort: "COM9",
        availablePorts: ["COM3"],
        customPathExists: true,
      }),
    ).toBeNull();
  });

  it("does not fall back to a custom path when the toggle is disabled", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        autoConnectEnabled: false,
        lastComPort: "/tmp/ttyVD-gui",
        availablePorts: [],
        customPathExists: true,
      }),
    ).toBeNull();
  });
  it("carries the saved link kind, so a direct cable is not reopened as an XBee", () => {
    expect(resolveAutoConnectPort({ ...BASE, lastLinkKind: "direct" })).toEqual({
      port: "COM3",
      linkKind: "direct",
    });
  });

  it("carries the saved link kind for a custom device path too", () => {
    expect(
      resolveAutoConnectPort({
        ...BASE,
        lastComPort: "/tmp/ttyVD-gui",
        lastLinkKind: "direct",
        availablePorts: [],
        customPathExists: true,
      }),
    ).toEqual({ port: "/tmp/ttyVD-gui", linkKind: "direct" });
  });
});
