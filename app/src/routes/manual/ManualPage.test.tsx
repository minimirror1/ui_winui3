import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import ManualTopicPage from "./ManualTopicPage";
import i18n from "@/i18n";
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
    <MemoryRouter future={ROUTER_FUTURE} initialEntries={[path]}>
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

  it("search results show title, section heading and a snippet with the terms in <mark>", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });

    fireEvent.change(within(nav).getByRole("combobox"), { target: { value: "시간대" } });

    const options = within(nav).getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[0]).toHaveTextContent(getTopic("ko", "app-settings")!.title);
    expect(options[0]).toHaveTextContent("§ 국가·시간대");
    const marks = Array.from(options[0].querySelectorAll("mark")).map((mark) => mark.textContent);
    expect(marks.length).toBeGreaterThan(1);
    expect(marks.every((text) => text === "시간대")).toBe(true);
    expect(within(nav).getByRole("status")).toHaveTextContent(`검색 결과 ${options.length}건`);
  });

  it("↑/↓ move the active result (wrapping) and Enter opens it at its section with ?q=", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    const input = within(nav).getByRole("combobox");

    fireEvent.change(input, { target: { value: "시간대" } });
    const options = within(nav).getAllByRole("option");
    expect(options.length).toBeGreaterThan(2);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(within(nav).getAllByRole("option").at(-1)).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });

    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    const notCanceled = fireEvent.keyDown(input, { key: "Enter" });

    expect(notCanceled).toBe(false);
    expect(screen.getByTestId("location")).toHaveTextContent(
      `/manual/app-settings?h=${encodeURIComponent("국가시간대")}&q=${encodeURIComponent("시간대")}`,
    );
    const heading = document.getElementById("국가시간대")!;
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(heading);
    expect(heading).toHaveClass("manual-heading-flash");
  });

  it("clicking a result jumps to its section too", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });

    fireEvent.change(within(nav).getByRole("combobox"), { target: { value: "안전 잠금" } });
    fireEvent.click(within(nav).getAllByRole("option")[0]);

    expect(screen.getByTestId("location")).toHaveTextContent(/^\/manual\/device-power\?h=/);
  });

  it("a topic opened with ?q= highlights the terms in its body until 「검색어 강조 끄기」", () => {
    renderAt(`/manual/app-settings?h=${encodeURIComponent("국가시간대")}&q=${encodeURIComponent("시간대")}`);
    const prose = document.querySelector(".manual-prose")!;

    const marks = prose.querySelectorAll("mark.manual-search-mark");
    expect(marks.length).toBeGreaterThan(3);
    expect(Array.from(marks).every((mark) => mark.textContent === "시간대")).toBe(true);
    expect(screen.getByText("본문에서 「시간대」 검색어를 강조하고 있어요")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "검색어 강조 끄기" }));

    expect(prose.querySelector("mark")).toBeNull();
    expect(screen.queryByRole("button", { name: "검색어 강조 끄기" })).not.toBeInTheDocument();
    expect(document.getElementById("국가시간대")).toHaveTextContent("국가·시간대");
  });

  it("navigating on without ?q= clears the body highlights", () => {
    renderAt(`/manual/getting-started?q=${encodeURIComponent("제목")}`);
    expect(document.querySelector(".manual-prose mark")).not.toBeNull();

    fireEvent.click(screen.getByText(/^다음:/));

    expect(document.querySelector(".manual-prose mark")).toBeNull();
  });

  it("no results shows 「검색 결과가 없어요」 with suggestions that search", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });
    const input = within(nav).getByRole("combobox");

    fireEvent.change(input, { target: { value: "xyzzyq" } });

    expect(within(nav).getByText("검색 결과가 없어요")).toBeInTheDocument();
    expect(within(nav).queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "업데이트" }));

    expect(input).toHaveValue("업데이트");
    expect(within(nav).getAllByRole("option").length).toBeGreaterThan(0);
  });

  it("shows a hint when only the other language's manual matched", () => {
    renderAt("/manual/getting-started");
    const nav = screen.getByRole("navigation", { name: "매뉴얼" });

    fireEvent.change(within(nav).getByRole("combobox"), { target: { value: "cut power" } });

    expect(within(nav).getByText(/영어 매뉴얼에서 찾은 결과예요/)).toBeInTheDocument();
    expect(within(nav).getAllByRole("option")[0]).toHaveTextContent(getTopic("ko", "device-power")!.title);
  });

  it("mounts the annotated guide into the topic's ```guide slot", () => {
    const { container } = renderAt("/manual/server-setup");

    const slot = container.querySelector('[data-manual-guide="server-wizard-store"]')!;
    expect(slot).not.toBeNull();
    const figure = within(slot as HTMLElement).getByRole("figure");
    expect(within(figure).getByRole("img", { name: /연결 마법사 3단계/ })).toBeInTheDocument();
    expect(within(figure).getAllByRole("listitem")).toHaveLength(4);
  });

  it("in Chinese, says the fallback hits came from the English manual (the one zh falls back to)", async () => {
    await act(async () => {
      await i18n.changeLanguage("zh");
    });
    try {
      renderAt("/manual/getting-started");
      const nav = screen.getByRole("navigation", { name: "使用手册" });

      fireEvent.change(within(nav).getByRole("combobox"), { target: { value: "cut power" } });

      expect(within(nav).getByText(/来自英文使用手册/)).toBeInTheDocument();
      expect(within(nav).getAllByRole("option")[0]).toHaveTextContent(getTopic("zh", "device-power")!.title);
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("mounts the guide with its zh texts when the UI language is Chinese", async () => {
    await act(async () => {
      await i18n.changeLanguage("zh");
    });
    try {
      const { container } = renderAt("/manual/server-setup");

      const slot = container.querySelector('[data-manual-guide="server-wizard-store"]')!;
      const figure = within(slot as HTMLElement).getByRole("figure");
      expect(within(figure).getByRole("img", { name: /连接向导第 3 步/ })).toBeInTheDocument();
      expect(within(figure).getAllByRole("listitem")[3]).toHaveTextContent("点击“使用此门店继续”。");
      expect(figure.querySelector(".manual-guide-label")).toHaveTextContent("只输入部分名称即可");
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });
});
