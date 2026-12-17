import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { backendCompare } from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { LocalPanel } from "./LocalPanel";

vi.mock("@/ipc/backend", () => ({
  backendGetSettings: vi.fn(),
  backendSaveSettings: vi.fn(),
  backendGetStoreList: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendCompare: vi.fn(),
  apiKeyGetPresence: vi.fn(),
  apiKeySet: vi.fn(),
}));

const compareMock = vi.mocked(backendCompare);

describe("Backend Settings — LocalPanel", () => {
  beforeEach(() => {
    compareMock.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("renders the local-settings fields and the identifiers card", () => {
    render(<LocalPanel />);

    expect(screen.getByText("로컬 PC 설정")).toBeInTheDocument();
    expect(screen.getByLabelText("PC 이름")).toBeInTheDocument();
    expect(screen.getByLabelText("소프트웨어 버전")).toBeInTheDocument();
    expect(screen.getByText("매장 및 PC 식별자")).toBeInTheDocument();
    expect(screen.getByLabelText("매장 ID")).toBeInTheDocument();
    expect(screen.getByLabelText("PC ID")).toBeInTheDocument();
  });

  it("requests and renders the comparison table on 서버 값 비교", async () => {
    compareMock.mockResolvedValue({
      canCompare: true,
      summaryMessage: "Some local settings differ from the server values.",
      summaryCode: "compare.someDiffer",
      fields: [
        { fieldName: "StoreId", isMatch: true, message: "", code: null, params: null },
        {
          fieldName: "PcId",
          isMatch: false,
          message: "PC ID: server value 'p1' differs from local value 'p2'.",
          code: "compare.valueDiffers",
          params: { displayName: "PC ID", server: "p1", local: "p2" },
        },
      ],
    });

    render(<LocalPanel />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "서버 값 비교" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(compareMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("비교 결과")).toBeInTheDocument();
    expect(screen.getByText("서버 값과 다른 로컬 설정이 있습니다.")).toBeInTheDocument();
    const matchRow = screen.getByText("StoreId: OK");
    expect(matchRow).toBeInTheDocument();
    expect(matchRow.className).toContain("text-muted-foreground");
    expect(matchRow.className).not.toContain("text-red-500");

    const mismatchRow = screen.getByText("PcId: PC ID 값이 서버와 다릅니다. 서버: 'p1', 로컬: 'p2'");
    expect(mismatchRow).toBeInTheDocument();
    expect(mismatchRow.className).toContain("text-[var(--conn-critical)]");
    expect(mismatchRow.className).not.toContain("text-red-500");
    // The same translated sentence sits under the PC ID input; the English log text is never shown.
    expect(screen.getByText("PC ID 값이 서버와 다릅니다. 서버: 'p1', 로컬: 'p2'")).toBeInTheDocument();
    expect(screen.queryByText(/differs from/)).not.toBeInTheDocument();
  });

  it("renders the comparison in English when the UI language is English", async () => {
    await i18n.changeLanguage("en");
    try {
      compareMock.mockResolvedValue({
        canCompare: true,
        summaryMessage: "Some local settings differ from the server values.",
        summaryCode: "compare.someDiffer",
        fields: [
          {
            fieldName: "DeviceObjectMappings",
            isMatch: false,
            message: "Local device 5 has no server Object ID.",
            code: "compare.deviceUnmapped",
            params: { deviceId: "5" },
          },
        ],
      });
      render(<LocalPanel />);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Compare with server" }));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.getByText("Some local settings differ from the server values.")).toBeInTheDocument();
      expect(
        screen.getByText("DeviceObjectMappings: Local device 5 has no server Object ID."),
      ).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("ko");
    }
  });

  it("falls back to the backend's message text when a result carries no code", async () => {
    compareMock.mockResolvedValue({
      canCompare: true,
      summaryMessage: "legacy summary",
      fields: [{ fieldName: "PcId", isMatch: false, message: "legacy row text" }],
    });
    render(<LocalPanel />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "서버 값 비교" }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("legacy summary")).toBeInTheDocument();
    expect(screen.getByText("PcId: legacy row text")).toBeInTheDocument();
  });
});
