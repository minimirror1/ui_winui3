import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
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
    expect(screen.getByLabelText("PC Name")).toBeInTheDocument();
    expect(screen.getByLabelText("Software Version")).toBeInTheDocument();
    expect(screen.getByText("스토어 및 PC 식별자")).toBeInTheDocument();
    expect(screen.getByLabelText("Store ID")).toBeInTheDocument();
    expect(screen.getByLabelText("PC ID")).toBeInTheDocument();
  });

  it("requests and renders the comparison table on 서버 값 비교", async () => {
    compareMock.mockResolvedValue({
      canCompare: true,
      summaryMessage: "서버 값과 다른 로컬 설정이 있습니다.",
      fields: [
        { fieldName: "StoreId", isMatch: true, message: "" },
        { fieldName: "PcId", isMatch: false, message: "PC ID: 서버 값 'p1'와 로컬 값 'p2'이 다릅니다." },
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
    expect(matchRow.className).toContain("text-[hsl(var(--muted-foreground))]");
    expect(matchRow.className).not.toContain("text-red-500");

    const mismatchRow = screen.getByText("PcId: PC ID: 서버 값 'p1'와 로컬 값 'p2'이 다릅니다.");
    expect(mismatchRow).toBeInTheDocument();
    expect(mismatchRow.className).toContain("text-[var(--conn-critical)]");
    expect(mismatchRow.className).not.toContain("text-red-500");
  });
});
