import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import App from "@/App";

// dependency-upgrade-plan step 4a: the app's routers run with the v7 future flags on react-router
// 6.30.x, so the 4b major bump is a no-op for routing behaviour.

vi.mock("@/ipc/updater", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/updater")>()),
  appFrontendReady: vi.fn(() => Promise.resolve()),
}));

async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeAll(() => {
  warn = vi.spyOn(console, "warn");
});
afterAll(() => {
  warn.mockRestore();
});

describe("router v7 future flags", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  // First test in the file: react-router warns once per module, so this is the render that
  // would log the warnings if App's HashRouter lacked a flag.
  it("App's HashRouter emits no React Router Future Flag Warning", async () => {
    render(<App />);
    await flushIpc();
    const flagWarnings = warn.mock.calls.filter((args: unknown[]) => String(args[0]).includes("Future Flag Warning"));
    expect(flagWarnings).toEqual([]);
  });

  it("opts into both component-router flags", () => {
    expect(ROUTER_FUTURE).toEqual({ v7_startTransition: true, v7_relativeSplatPath: true });
  });

  it("redirects an unknown hash to the dashboard", async () => {
    window.location.hash = "#/no-such-route";
    render(<App />);
    await flushIpc();
    expect(window.location.hash).toBe("#/dashboard");
    expect(screen.getByRole("heading", { name: "현황" })).toBeInTheDocument();
  });

  it("navigates between top-level routes via the sidebar links", async () => {
    render(<App />);
    await flushIpc();
    fireEvent.click(screen.getByRole("link", { name: "진단" }));
    await flushIpc();
    expect(window.location.hash).toBe("#/diagnostics/status");
    fireEvent.click(screen.getByRole("link", { name: "설정" }));
    await flushIpc();
    expect(window.location.hash).toBe("#/setup/connection");
  });

  it("resolves a relative link inside a splat route against the full matched path (v7_relativeSplatPath)", async () => {
    render(
      <MemoryRouter initialEntries={["/files/a"]} future={ROUTER_FUTURE}>
        <Routes>
          <Route path="files/*" element={<Link to="child">child</Link>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    // Flag off (v6): "/files/child". Flag on (v7): relative to "/files/a".
    expect(screen.getByRole("link", { name: "child" })).toHaveAttribute("href", "/files/a/child");
  });

  it("keeps useNavigate, Link and back navigation synchronous enough for click-then-assert", async () => {
    function Nav() {
      const navigate = useNavigate();
      return (
        <>
          <Where />
          <Link to="/b">to b</Link>
          <button onClick={() => navigate(-1)}>back</button>
          <button onClick={() => navigate("/c")}>to c</button>
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={["/a"]} future={ROUTER_FUTURE}>
        <Routes>
          <Route path="*" element={<Nav />} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("link", { name: "to b" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/b");
    fireEvent.click(screen.getByRole("button", { name: "to c" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/c");
    fireEvent.click(screen.getByRole("button", { name: "back" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/b");
  });
});
