import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { backendSaveSettings } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { MappingDialog } from "./MappingDialog";
import { MappingList } from "./MappingList";

vi.mock("@/ipc/backend", () => ({
  backendSaveSettings: vi.fn(),
}));

const saveSettings = vi.mocked(backendSaveSettings);

function setServerObjectsAndMappings() {
  useBackendSettingsStore.setState({
    serverObjects: [
      { objectId: "obj-1", objectName: "Arm" },
      { objectId: "obj-2", objectName: "Leg" },
    ],
    deviceObjectMappings: [{ deviceId: 3, objectId: "obj-1" }],
  });
}

describe("MappingDialog", () => {
  beforeEach(() => {
    saveSettings.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("builds its rows from the store's current server objects + mappings when opened", () => {
    setServerObjectsAndMappings();
    render(<MappingDialog open onOpenChange={() => {}} />);

    expect(screen.getByLabelText("Arm (obj-1)")).toHaveValue("3");
    expect(screen.getByLabelText("Leg (obj-2)")).toHaveValue("");
  });

  it("rejects a non-numeric local id and keeps the dialog open", async () => {
    setServerObjectsAndMappings();
    const onOpenChange = vi.fn();
    render(<MappingDialog open onOpenChange={onOpenChange} />);

    fireEvent.change(screen.getByLabelText("Leg (obj-2)"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    const validationText = screen.getByText("WinUI 로컬 오브제 ID는 숫자로 입력해야 합니다.");
    expect(validationText).toBeInTheDocument();
    expect(validationText.className).toContain("text-[var(--conn-critical)]");
    expect(validationText.className).not.toContain("text-red-500");
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it("rejects a duplicate local id and keeps the dialog open", () => {
    setServerObjectsAndMappings();
    const onOpenChange = vi.fn();
    render(<MappingDialog open onOpenChange={onOpenChange} />);

    fireEvent.change(screen.getByLabelText("Leg (obj-2)"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    expect(screen.getByText("중복된 WinUI 로컬 오브제 ID가 있습니다.")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("an emptied local id deletes that mapping on save, and the read-only list refreshes", async () => {
    setServerObjectsAndMappings();
    saveSettings.mockResolvedValue({
      settings: {
        isSyncEnabled: true,
        baseUrl: "",
        bearerToken: "",
        storeId: "",
        storeName: "",
        storeCountryCode: "",
        pcId: "",
        pcName: "",
        softwareVersion: "",
        deviceObjectMappings: [],
        serverObjects: [],
        syncIntervalSeconds: 5,
      },
      pcSyncOk: null,
      pcSyncMessage: null,
    });

    render(<MappingList />);

    fireEvent.click(screen.getByRole("button", { name: "매핑 편집" }));
    fireEvent.change(screen.getByLabelText("Arm (obj-1)"), { target: { value: "" } });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "저장" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ deviceObjectMappings: [] }),
    );
    expect(useBackendSettingsStore.getState().deviceObjectMappings).toEqual([]);
  });

  it("cancel discards edits without saving", () => {
    setServerObjectsAndMappings();
    const onOpenChange = vi.fn();
    render(<MappingDialog open onOpenChange={onOpenChange} />);

    fireEvent.change(screen.getByLabelText("Leg (obj-2)"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(saveSettings).not.toHaveBeenCalled();
  });
});
