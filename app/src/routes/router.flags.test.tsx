import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router";
import App from "@/App";

// dependency-upgrade-plan step 4: regression tests for the v7 routing defaults the app relied on
// as opt-in future flags on 6.30.x (startTransition, relative splat paths). No flags are passed.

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

describe("router v7 defaults", () => {
  afterEach(() => {
    window.location.hash = "";
  });

  // First test in the file: react-router warns once per module, so this render would surface any
  // router warning (future flags, deprecations) from App's HashRouter.
  it("App's HashRouter emits no React Router warning", async () => {
    render(<App />);
    await flushIpc();
    const routerWarnings = warn.mock.calls.filter((args: unknown[]) => String(args[0]).includes("React Router"));
    expect(routerWarnings).toEqual([]);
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

  it("resolves a relative link inside a splat route against the full matched path", async () => {
    render(
      <MemoryRouter initialEntries={["/files/a"]}>
        <Routes>
          <Route path="files/*" element={<Link to="child">child</Link>} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    // v6 default would give "/files/child"; v7 resolves relative to "/files/a".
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
      <MemoryRouter initialEntries={["/a"]}>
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
