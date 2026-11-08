import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useApplyTheme } from "./useApplyTheme";
import { useThemeStore } from "@/stores/themeStore";

/**
 * A controllable `prefers-color-scheme: dark` query. `listeners` is what is currently subscribed,
 * so a test can tell "stopped following the OS" from "still following but ignoring it".
 */
function mockSystemScheme(initialDark: boolean) {
  const original = window.matchMedia;
  const listeners = new Set<() => void>();
  let dark = initialDark;

  window.matchMedia = ((query: string) => ({
    get matches() {
      return dark;
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;

  return {
    listeners,
    setDark(next: boolean) {
      dark = next;
      listeners.forEach((listener) => listener());
    },
    restore() {
      window.matchMedia = original;
    },
  };
}

const isDark = () => document.documentElement.classList.contains("dark");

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

  // `.dark` is also what flips `color-scheme` in app.css, so these decide whether a native
  // select's popup list matches the window, not just the Tailwind `dark:` variants.
  describe("Default (follow the OS)", () => {
    let system: ReturnType<typeof mockSystemScheme>;

    beforeEach(() => {
      useThemeStore.setState({ theme: "Default" });
    });

    afterEach(() => {
      system.restore();
    });

    it("starts from the OS scheme", () => {
      system = mockSystemScheme(true);
      renderHook(() => useApplyTheme());
      expect(isDark()).toBe(true);
    });

    it("re-resolves when the OS scheme changes while the app is running", () => {
      system = mockSystemScheme(false);
      renderHook(() => useApplyTheme());
      expect(isDark()).toBe(false);

      act(() => system.setDark(true));
      expect(isDark()).toBe(true);

      act(() => system.setDark(false));
      expect(isDark()).toBe(false);
    });

    it("stops following the OS once Light or Dark is chosen, and follows again on Default", () => {
      system = mockSystemScheme(true);
      renderHook(() => useApplyTheme());
      expect(system.listeners.size).toBe(1);

      act(() => useThemeStore.getState().setTheme("Light"));
      expect(isDark()).toBe(false);
      expect(system.listeners.size).toBe(0);
      act(() => system.setDark(false));
      act(() => system.setDark(true));
      expect(isDark()).toBe(false);

      act(() => useThemeStore.getState().setTheme("Dark"));
      expect(isDark()).toBe(true);
      expect(system.listeners.size).toBe(0);

      act(() => useThemeStore.getState().setTheme("Default"));
      expect(system.listeners.size).toBe(1);
      act(() => system.setDark(false));
      expect(isDark()).toBe(false);
    });

    it("unsubscribes on unmount", () => {
      system = mockSystemScheme(false);
      const { unmount } = renderHook(() => useApplyTheme());
      expect(system.listeners.size).toBe(1);
      unmount();
      expect(system.listeners.size).toBe(0);
    });
  });
});
