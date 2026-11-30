import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { AppTab } from "./AppTab";

vi.mock("@/ipc/settings", () => ({
  getAppSettings: vi.fn().mockRejectedValue(new Error("no tauri backend")),
  setTheme: vi.fn(),
  settingsPatch: vi.fn(),
}));

describe("AppTab", () => {
  it("links to the release notes page", () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <Routes>
          <Route path="/" element={<AppTab />} />
          <Route path="/release-notes" element={<div>릴리스 노트 화면</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: "릴리스 노트 · 업데이트 확인" })).toHaveAttribute(
      "href",
      "/release-notes",
    );
  });
});
