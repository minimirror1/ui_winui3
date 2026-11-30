import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { useManualLang } from "./useManualLang";

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("ko");
  });
});

describe("useManualLang", () => {
  it("follows the UI language, Chinese included", async () => {
    const { result } = renderHook(() => useManualLang());
    expect(result.current).toBe("ko");

    for (const lang of ["zh", "en", "ko"] as const) {
      await act(async () => {
        await i18n.changeLanguage(lang);
      });
      expect(result.current).toBe(lang);
    }
  });
});
