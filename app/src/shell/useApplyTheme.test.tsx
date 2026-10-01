import { afterEach, describe, expect, it } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useApplyTheme } from "./useApplyTheme";
import { useThemeStore } from "@/stores/themeStore";

describe("useApplyTheme", () => {
  afterEach(() => {
    document.documentElement.classList.remove("dark");
    useThemeStore.setState({ theme: "Default" });
  });

  it("toggles the .dark class on <html> without a restart when the theme changes", () => {
    renderHook(() => useApplyTheme());

    expect(document.documentElement.classList.contains("dark")).toBe(false);

    act(() => {
      useThemeStore.getState().setTheme("Dark");
    });
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    act(() => {
      useThemeStore.getState().setTheme("Light");
    });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });
});
