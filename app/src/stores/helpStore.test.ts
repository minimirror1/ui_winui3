import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { useHelpStore } from "./helpStore";

describe("useHelpStore", () => {
  afterEach(() => {
    useHelpStore.getState().close();
  });

  it("opens a topic directly by id", () => {
    useHelpStore.getState().open({ topicId: "getting-started" });
    expect(useHelpStore.getState().topicId).toBe("getting-started");
  });

  it("resolves a screen key to the topic that claims it", () => {
    useHelpStore.getState().open({ screenKey: "dashboard" });
    expect(useHelpStore.getState().topicId).toBe("dashboard");
  });

  it("resolves a screen key against the current i18n language", async () => {
    await i18n.changeLanguage("en");
    try {
      useHelpStore.getState().open({ screenKey: "device/power" });
      expect(useHelpStore.getState().topicId).toBe("device-power");
    } finally {
      await i18n.changeLanguage("ko");
    }
  });

  it("close() clears the open topic and its anchor", () => {
    useHelpStore.getState().open({ topicId: "getting-started", anchor: "x" });
    useHelpStore.getState().close();
    expect(useHelpStore.getState().topicId).toBeNull();
    expect(useHelpStore.getState().anchor).toBeNull();
  });

  it("keeps the anchor of either target kind, and drops it when the next open has none", () => {
    useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
    expect(useHelpStore.getState()).toMatchObject({ topicId: "server-setup", anchor: "api-키" });

    useHelpStore.getState().open({ screenKey: "dashboard", anchor: "a" });
    expect(useHelpStore.getState()).toMatchObject({ topicId: "dashboard", anchor: "a" });

    useHelpStore.getState().open({ topicId: "server-setup" });
    expect(useHelpStore.getState().anchor).toBeNull();
  });

  it("bumps requestId on every open, even for the same topic and anchor", () => {
    const before = useHelpStore.getState().requestId;
    useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
    useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
    expect(useHelpStore.getState().requestId).toBe(before + 2);
  });
});
