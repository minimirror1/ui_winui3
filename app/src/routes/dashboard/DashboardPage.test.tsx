import { describe, expect, it } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DashboardRoute from "./DashboardPage";

async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("DashboardPage", () => {
  it("renders the header and opens the scan dialog from the scan button", async () => {
    render(
      <MemoryRouter>
        <DashboardRoute />
      </MemoryRouter>,
    );
    await flushIpc();

    expect(screen.getByText("장치 목록")).toBeInTheDocument();
    expect(screen.queryByText("장치 검색", { selector: "h2" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "장치 검색" }));

    expect(screen.getByText("장치 검색", { selector: "h2" })).toBeInTheDocument();
  });
});
