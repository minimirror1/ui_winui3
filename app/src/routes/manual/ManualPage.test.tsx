import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ManualTopicPage from "./ManualTopicPage";
import { getTopic } from "@/manual";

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

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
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
    const currentTitle = getTopic("ko", "getting-started")!.title;
    expect(within(nav).getByText(currentTitle).closest("a")).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByText(getTopic("ko", "operating-hours")!.title)).toBeInTheDocument();
    expect(within(nav).getByText(getTopic("ko", "faq")!.title)).toBeInTheDocument();
  });

  it("renders the current topic's heading TOC", () => {
    renderAt("/manual/getting-started");

    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    expect(within(nav).getByText("제목 줄")).toBeInTheDocument();
    expect(within(nav).getByText("왼쪽 메뉴")).toBeInTheDocument();
  });

  it("scrolls to the heading named by ?h= after render", () => {
    renderAt("/manual/getting-started?h=titlebar");

    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("the operating-hours NOTE's link to the send section follows the manual link handler, not a bare #hash", () => {
    // A plain <a href="#장치에-보내기"> would change location.hash, which HashRouter reads as a route
    // that no <Route> matches — the whole window goes blank.
    renderAt("/manual/operating-hours");

    fireEvent.click(screen.getByRole("link", { name: "장치에 보내기" }));

    expect(screen.getByTestId("location")).toHaveTextContent("/manual/operating-hours?h=장치에-보내기");
    expect(document.getElementById("장치에-보내기")).not.toBeNull();
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it("a bare #anchor link scrolls to its heading in place instead of changing the URL hash", () => {
    // `[API 키](#api-키)` renders as <a href="#api-키">; left to the browser it would set
    // location.hash to a route no <Route> matches and blank the window.
    renderAt("/manual/server-setup");
    const link = document.querySelector<HTMLAnchorElement>('.manual-prose a[href="#api-키"]')!;

    const notCanceled = fireEvent.click(link);

    expect(notCanceled).toBe(false);
    expect(window.location.hash).toBe("");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/manual\/server-setup$/);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    expect(scrolled.map((element) => element.id)).toEqual(["api-키"]);
  });

  it("resets the content scroll position to top when navigating to a new topic without ?h=", () => {
    renderAt("/manual/getting-started");

    const scrollContainer = screen.getByTestId("manual-scroll-container");
    scrollContainer.scrollTop = 200;

    fireEvent.click(screen.getByText(/^다음:/));

    expect(scrollContainer.scrollTop).toBe(0);
  });

  it("highlights the active heading when IntersectionObserver reports it visible", () => {
    renderAt("/manual/getting-started");

    const observer = FakeIntersectionObserver.instances[0];
    const target = document.getElementById("titlebar")!;
    act(() => {
      observer.callback(
        [{ isIntersecting: true, target } as unknown as IntersectionObserverEntry],
        observer as unknown as IntersectionObserver,
      );
    });

    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    expect(within(nav).getByText("제목 줄")).toHaveAttribute("aria-current", "true");
  });

  it("search replaces the tree with results", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });

    fireEvent.change(within(nav).getByPlaceholderText("매뉴얼 검색"), { target: { value: "안전 잠금" } });

    expect(within(nav).getByText(getTopic("ko", "device-power")!.title)).toBeInTheDocument();
    expect(within(nav).queryByText(getTopic("ko", "operating-hours")!.title)).not.toBeInTheDocument();
  });

  it("Escape in the search input clears the query and prevents the default action", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    const input = within(nav).getByPlaceholderText("매뉴얼 검색") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "안전 잠금" } });
    const notCanceled = fireEvent.keyDown(input, { key: "Escape" });

    expect(notCanceled).toBe(false);
    expect(input).toHaveValue("");
  });
});
