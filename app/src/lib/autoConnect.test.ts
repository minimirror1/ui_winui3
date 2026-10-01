import { describe, expect, it } from "vitest";
import { resolveAutoConnectPort } from "./autoConnect";

/** Port of `SettingsViewModel.StartLastPortAutoConnectIfEnabled`'s guard-chain cases. */
describe("resolveAutoConnectPort", () => {
  const BASE = {
    autoConnectEnabled: true,
    virtualMode: false,
    lastComPort: "COM3",
    availablePorts: ["COM3", "COM4"],
  };

  it("resolves the last port when every guard passes", () => {
    expect(resolveAutoConnectPort(BASE)).toEqual({ port: "COM3" });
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
    ).toEqual({ port: "COM3" });
  });

  it("returns null when the available port list is empty", () => {
    expect(resolveAutoConnectPort({ ...BASE, availablePorts: [] })).toBeNull();
  });
});
