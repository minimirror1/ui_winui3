import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { apiKeySet } from "@/ipc/backend";
import { isApiKeyPromptSkipped } from "@/shell/apiKeyPromptSkip";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { ApiKeyPromptDialog } from "./ApiKeyPromptDialog";

vi.mock("@/ipc/backend", () => ({
  apiKeySet: vi.fn(),
}));

const setKey = vi.mocked(apiKeySet);

describe("ApiKeyPromptDialog", () => {
  beforeEach(() => {
    setKey.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
    localStorage.clear();
  });

  it("disables Save until the key is non-blank, and trims before sending", async () => {
    setKey.mockResolvedValue(true);
    render(<ApiKeyPromptDialog open onClose={() => {}} />);

    const saveButton = screen.getByRole("button", { name: "저장" });
    expect(saveButton).toBeDisabled();

    const input = screen.getByLabelText("백엔드 API 키", { selector: "input" }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });
    expect(saveButton).toBeDisabled();

    fireEvent.change(input, { target: { value: "  sk-secret  " } });
    expect(saveButton).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(saveButton);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(setKey).toHaveBeenCalledWith("sk-secret");
  });

  it("never renders the plaintext key, before or after saving", async () => {
    setKey.mockResolvedValue(true);
    const onClose = vi.fn();
    render(<ApiKeyPromptDialog open onClose={onClose} />);

    const SECRET = "sk-super-secret";
    const input = screen.getByLabelText("백엔드 API 키", { selector: "input" }) as HTMLInputElement;
    expect(input.type).toBe("password");
    fireEvent.change(input, { target: { value: SECRET } });
    expect(document.body.textContent).not.toContain(SECRET);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(document.body.textContent).not.toContain(SECRET);
    expect(onClose).toHaveBeenCalled();
  });

  it("closes and allows backend tasks once the save actually persists the key", async () => {
    setKey.mockResolvedValue(true);
    const onClose = vi.fn();
    render(<ApiKeyPromptDialog open onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("백엔드 API 키", { selector: "input" }), { target: { value: "sk-1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open and shows the error when the save fails", async () => {
    setKey.mockImplementation(async () => {
      useBackendSettingsStore.setState({ localStatusMessage: "keyring unavailable" });
      return false;
    });
    const onClose = vi.fn();
    render(<ApiKeyPromptDialog open onClose={onClose} />);

    fireEvent.change(screen.getByLabelText("백엔드 API 키", { selector: "input" }), { target: { value: "sk-1" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onClose).not.toHaveBeenCalled();
    const errorText = screen.getByText("keyring unavailable");
    expect(errorText).toBeInTheDocument();
    expect(errorText.className).toContain("text-[var(--conn-critical)]");
    expect(errorText.className).not.toContain("text-red-500");
  });

  it("renders exactly two footer buttons, and API 키 없이 시작 writes the skip flag", () => {
    const onClose = vi.fn();
    render(<ApiKeyPromptDialog open onClose={onClose} />);

    expect(screen.getAllByRole("button")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "API 키 없이 시작" }));

    expect(isApiKeyPromptSkipped()).toBe(true);
    expect(localStorage.getItem("acc:apiKeyPromptSkipped")).toBe("true");
  });

  it("API 키 없이 시작 closes without saving or allowing backend tasks", () => {
    const onClose = vi.fn();
    const setApiKeySpy = vi.spyOn(useBackendSettingsStore.getState(), "setApiKey");
    const setBackendTasksAllowedSpy = vi.spyOn(
      useBackendSettingsStore.getState(),
      "setBackendTasksAllowed",
    );
    render(<ApiKeyPromptDialog open onClose={onClose} />);

    fireEvent.click(screen.getByRole("button", { name: "API 키 없이 시작" }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(setKey).not.toHaveBeenCalled();
    expect(setApiKeySpy).not.toHaveBeenCalled();
    expect(setBackendTasksAllowedSpy).not.toHaveBeenCalled();
  });
});
