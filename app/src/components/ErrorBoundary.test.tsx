import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Link, MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { ErrorBoundary } from "./ErrorBoundary";

function Bomb(): never {
  throw new Error("kaboom");
}

/** Mirrors `shell/AppShell.tsx`: nav links outside the boundary, `resetKey` = pathname. */
function ShellLike() {
  const { pathname } = useLocation();
  return (
    <>
      <nav>
        <Link to="/broken">broken</Link>
        <Link to="/fine">fine</Link>
      </nav>
      <main>
        <ErrorBoundary resetKey={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </>
  );
}

function renderShell(initialPath: string) {
  return render(
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[initialPath]}>
      <Routes>
        <Route element={<ShellLike />}>
          <Route path="/broken" element={<Bomb />} />
          <Route path="/fine" element={<span>fine page</span>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("components — ErrorBoundary", () => {
  it("renders its children when nothing has thrown", () => {
    render(
      <ErrorBoundary>
        <span>fine</span>
      </ErrorBoundary>,
    );

    expect(screen.getByText("fine")).toBeInTheDocument();
  });

  it("catches a thrown render error and shows a friendly fallback, raw message folded away", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("문제가 발생했어요")).toBeInTheDocument();
    expect(screen.getByText("다른 메뉴로 이동하거나 다시 시도해 보세요.")).toBeInTheDocument();
    expect(screen.queryByText("kaboom")).not.toBeInTheDocument();

    const details = screen.getByRole("button", { name: "자세히" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(details);
    expect(screen.getByText("kaboom")).toBeInTheDocument();

    consoleError.mockRestore();
  });

  it("lets the user retry, re-rendering children if they no longer throw", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldThrow = true;
    function MaybeBomb() {
      if (shouldThrow) {
        throw new Error("still broken");
      }
      return <span>recovered</span>;
    }

    render(
      <ErrorBoundary>
        <MaybeBomb />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    shouldThrow = false;
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("recovered")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("clears the fallback when the route changes, so other pages still render", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    renderShell("/broken");
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("link", { name: "fine" }));

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("fine page")).toBeInTheDocument();

    // Going back to the broken route catches again — the reset is per navigation, not a disarm.
    fireEvent.click(screen.getByRole("link", { name: "broken" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("keeps the fallback while the reset key stays the same", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <Bomb />
      </ErrorBoundary>,
    );
    rerender(
      <ErrorBoundary resetKey="/a">
        <span>would render</span>
      </ErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("would render")).not.toBeInTheDocument();
    consoleError.mockRestore();
  });
});
