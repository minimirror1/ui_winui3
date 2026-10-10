import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { apiKeySet } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ConnectionSection } from "./ConnectionSection";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
}));

const setApiKey = vi.mocked(apiKeySet);

describe("Backend Settings — ConnectionSection", () => {
  beforeEach(() => {
    setApiKey.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("never renders the plaintext API key in the DOM, before or after submitting it", async () => {
    setApiKey.mockResolvedValue(true);
    const SECRET = "sk-super-secret-value";

    render(<ConnectionSection />);
    fireEvent.click(screen.getByRole("button", { name: "서버 접속 정보 수정" }));

    const apiKeyInput = screen.getByLabelText("API 키 (X-API-Key)") as HTMLInputElement;
    expect(apiKeyInput.type).toBe("password");

    fireEvent.change(apiKeyInput, { target: { value: SECRET } });
    expect(apiKeyInput.value).toBe(SECRET);
    expect(document.body.textContent).not.toContain(SECRET);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "설정" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(setApiKey).toHaveBeenCalledWith(SECRET);
    // The input clears itself immediately after submit, regardless of outcome — the key never
    // survives a re-render once `api_key_set` has been called.
    expect(apiKeyInput.value).toBe("");
    expect(document.body.textContent).not.toContain(SECRET);
    expect(screen.getByText("API 키가 설정되어 있습니다.")).toBeInTheDocument();
  });

  it("deletes the stored key when submitted blank", async () => {
    setApiKey.mockResolvedValue(false);
    render(<ConnectionSection />);
    fireEvent.click(screen.getByRole("button", { name: "서버 접속 정보 수정" }));

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "설정" }));
      await Promise.resolve();
    });

    expect(setApiKey).toHaveBeenCalledWith("");
    expect(screen.getByText("API 키가 설정되어 있지 않습니다.")).toBeInTheDocument();
  });
});
