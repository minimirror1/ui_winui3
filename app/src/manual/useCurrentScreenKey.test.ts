import { describe, expect, it } from "vitest";
import { screenKeyForPath } from "./useCurrentScreenKey";

describe("screenKeyForPath", () => {
  it("maps /dashboard to the dashboard screen key", () => {
    expect(screenKeyForPath("/dashboard", "")).toBe("dashboard");
  });

  it("maps /release-notes to the release-notes screen key", () => {
    expect(screenKeyForPath("/release-notes", "")).toBe("release-notes");
  });

  it("maps /setup/<section> to setup/<section>", () => {
    expect(screenKeyForPath("/setup/connection", "")).toBe("setup/connection");
    expect(screenKeyForPath("/setup/server", "")).toBe("setup/server");
    expect(screenKeyForPath("/setup/hours", "")).toBe("setup/hours");
    expect(screenKeyForPath("/setup/app", "")).toBe("setup/app");
    expect(screenKeyForPath("/setup/wallpaper", "")).toBe("setup/wallpaper");
    expect(screenKeyForPath("/setup/lan-web", "")).toBe("setup/lan-web");
  });

  it("maps /diagnostics/<section> to diagnostics/<section>", () => {
    expect(screenKeyForPath("/diagnostics/status", "")).toBe("diagnostics/status");
    expect(screenKeyForPath("/diagnostics/serial", "")).toBe("diagnostics/serial");
    expect(screenKeyForPath("/diagnostics/server", "")).toBe("diagnostics/server");
  });

  it("returns null for an unknown setup/diagnostics section", () => {
    expect(screenKeyForPath("/setup/bogus", "")).toBeNull();
    expect(screenKeyForPath("/diagnostics/bogus", "")).toBeNull();
  });

  it("maps /devices/:id to device/overview by default", () => {
    expect(screenKeyForPath("/devices/7", "")).toBe("device/overview");
  });

  it("maps /devices/:id?tab= to the matching device/<tab> screen key", () => {
    expect(screenKeyForPath("/devices/7", "?tab=power")).toBe("device/power");
    expect(screenKeyForPath("/devices/7", "?tab=files")).toBe("device/files");
    expect(screenKeyForPath("/devices/7", "?tab=inspect")).toBe("device/inspect");
  });

  it("falls back to device/overview for an invalid ?tab=", () => {
    expect(screenKeyForPath("/devices/7", "?tab=bogus")).toBe("device/overview");
  });

  it("returns null for /manual and anything else unmapped", () => {
    expect(screenKeyForPath("/manual", "")).toBeNull();
    expect(screenKeyForPath("/manual/getting-started", "")).toBeNull();
    expect(screenKeyForPath("/manual-index", "")).toBeNull();
    expect(screenKeyForPath("/", "")).toBeNull();
  });
});
