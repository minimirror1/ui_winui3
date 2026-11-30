import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import i18n from "@/i18n";
import { getAppSettings } from "@/ipc/settings";
import { toSupportedLanguage, useBootLanguage } from "./useBootLanguage";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn(),
}));

const getAppSettingsMock = vi.mocked(getAppSettings);

describe("toSupportedLanguage", () => {
  it.each([
    ["en-US", "en"],
    ["EN", "en"],
    ["ko-KR", "ko"],
    ["zh-CN", "zh"],
    ["zh", "zh"],
    ["", "ko"],
    ["fr-FR", "ko"],
  ] as const)("maps %s to %s", (input, expected) => {
    expect(toSupportedLanguage(input)).toBe(expected);
  });
});

describe("useBootLanguage", () => {
  beforeEach(() => {
    getAppSettingsMock.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("switches i18next to the language stored in app-settings.json", async () => {
    getAppSettingsMock.mockResolvedValue({ language: "en-US" } as never);

    renderHook(() => useBootLanguage());

    // `changeLanguage` resolves over several microtasks of its own, so poll rather than
    // guessing how many to flush.
    await waitFor(() => expect(i18n.language).toBe("en"));
  });

  it("swallows a rejected load — no Tauri backend in tests or web preview", async () => {
    getAppSettingsMock.mockRejectedValue(new Error("no tauri backend"));

    renderHook(() => useBootLanguage());

    await act(async () => {
      await Promise.resolve();
    });

    expect(i18n.language).toBe("ko");
  });
});
