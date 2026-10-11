import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ManualTopicPage from "./ManualTopicPage";

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  callback: IntersectionObserverCallback;
  observed: Element[] = [];

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: Element) {
    this.observed.push(target);
  }

  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/manual/:topicId" element={<ManualTopicPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ManualTopicPage", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver as unknown as typeof IntersectionObserver);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the topic tree grouped by section, with the current topic highlighted", () => {
    renderAt("/manual/getting-started");

    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    expect(within(nav).getByText("시작하기").closest("a")).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByText("고급 설정")).toBeInTheDocument();
    expect(within(nav).getByText("문제 해결 기본")).toBeInTheDocument();
  });

  it("renders the current topic's heading TOC", () => {
    renderAt("/manual/getting-started");

    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    expect(within(nav).getByText("연결하기")).toBeInTheDocument();
    expect(within(nav).getByText("지원 포트")).toBeInTheDocument();
  });

  it("scrolls to the heading named by ?h= after render", () => {
    renderAt("/manual/getting-started?h=connect-step");

    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("highlights the active heading when IntersectionObserver reports it visible", () => {
    renderAt("/manual/getting-started");

    const observer = FakeIntersectionObserver.instances[0];
    const target = document.getElementById("connect-step")!;
    act(() => {
      observer.callback(
        [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    });

    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    expect(within(nav).getByText("연결하기")).toHaveAttribute("aria-current", "true");
  });

  it("search replaces the tree with results", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });

    fireEvent.change(within(nav).getByPlaceholderText("매뉴얼 검색"), { target: { value: "펌웨어" } });

    expect(within(nav).getByText("고급 설정")).toBeInTheDocument();
    expect(within(nav).queryByText("문제 해결 기본")).not.toBeInTheDocument();
  });

  it("Escape in the search input clears the query and prevents the default action", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    const input = within(nav).getByPlaceholderText("매뉴얼 검색") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "펌웨어" } });
    const notCanceled = fireEvent.keyDown(input, { key: "Escape" });

    expect(notCanceled).toBe(false);
    expect(input).toHaveValue("");
  });
});
