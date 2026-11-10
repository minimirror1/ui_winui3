import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { appFrontendReady } from "@/ipc/updater";
import { useFrontendReady } from "./useFrontendReady";

vi.mock("@/ipc/updater", () => ({ appFrontendReady: vi.fn() }));

const readyMock = vi.mocked(appFrontendReady);

describe("useFrontendReady", () => {
  beforeEach(() => {
    readyMock.mockReset().mockResolvedValue(undefined);
  });

  it("sends app_frontend_ready once the app has mounted", () => {
    renderHook(() => useFrontendReady());

    expect(readyMock).toHaveBeenCalledTimes(1);
  });

  it("does not send it again on a re-render", () => {
    const { rerender } = renderHook(() => useFrontendReady());

    rerender();
    rerender();

    expect(readyMock).toHaveBeenCalledTimes(1);
  });

  it("sends it once under StrictMode's dev-only unmount/remount, as main.tsx renders", () => {
    renderHook(() => useFrontendReady(), { wrapper: StrictMode });

    expect(readyMock).toHaveBeenCalledTimes(1);
  });

  it("swallows a rejection (no Tauri backend) instead of raising an unhandled one", async () => {
    readyMock.mockRejectedValue(new Error("no tauri"));

    expect(() => renderHook(() => useFrontendReady())).not.toThrow();
    await act(async () => {
      await Promise.resolve();
    });

    expect(readyMock).toHaveBeenCalledTimes(1);
  });
});
