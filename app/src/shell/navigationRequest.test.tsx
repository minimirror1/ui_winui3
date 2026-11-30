import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { AppShell } from "./AppShell";
import { requestNavigation, useNavigationRequestStore } from "./navigationRequest";

vi.mock("./TitleBar", () => ({ TitleBar: () => null }));
vi.mock("./SidebarTrafficIndicators", () => ({ SidebarTrafficIndicators: () => null }));
vi.mock("@/routes/dashboard/useTimeSyncEvents", () => ({ useTimeSyncEvents: () => undefined }));

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname} ${JSON.stringify(location.state)}`}</p>;
}

describe("shell — navigation requests from outside the router", () => {
  beforeEach(() => {
    useNavigationRequestStore.setState({ request: null });
  });

  it("AppShell goes to the requested route with its state, once", async () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE} initialEntries={["/diagnostics/status"]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="*" element={<Where />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    act(() => requestNavigation("/dashboard", { openScan: true }));

    expect(await screen.findByText('/dashboard {"openScan":true}')).toBeInTheDocument();
    expect(useNavigationRequestStore.getState().request).toBeNull();
  });
});
