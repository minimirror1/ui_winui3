import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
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

function renderSection() {
  render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <ConnectionSection />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: "서버 접속 정보 수정" }));
}

describe("Backend Settings — ConnectionSection", () => {
  beforeEach(() => {
    vi.mocked(apiKeySet).mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("has no API-key input any more — it links to the wizard's key screen instead (§D.3)", () => {
    renderSection();

    expect(screen.queryByLabelText("API 키 (X-API-Key)")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "설정" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "마법사의 API 키 단계 열기" })).toHaveAttribute(
      "href",
      "/setup/server/connect?step=key",
    );
    expect(apiKeySet).not.toHaveBeenCalled();
  });

  it("still shows whether a key is stored", () => {
    useBackendSettingsStore.setState({ apiKeyPresent: true });
    renderSection();

    expect(screen.getByText("API 키가 설정되어 있어요.")).toBeInTheDocument();
  });
});
