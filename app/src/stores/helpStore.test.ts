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
    expect(useHelpStore.getState().topicId).toBe("getting-started");
  });

  it("resolves a screen key against the current i18n language", async () => {
    await i18n.changeLanguage("en");
    try {
      useHelpStore.getState().open({ screenKey: "device/power" });
      expect(useHelpStore.getState().topicId).toBe("troubleshooting-basics");
    } finally {
      await i18n.changeLanguage("ko");
    }
  });

  it("close() clears the open topic", () => {
    useHelpStore.getState().open({ topicId: "getting-started" });
    useHelpStore.getState().close();
    expect(useHelpStore.getState().topicId).toBeNull();
  });
});
