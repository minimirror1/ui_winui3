import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { HelpSheet } from "./HelpSheet";
import { useHelpStore } from "@/stores/helpStore";
import { StopAllButton } from "@/shell/StopAllButton";
import { getTopic, renderTopic, type Topic } from "@/manual";

vi.mock("@/manual", async () => {
  const actual = await vi.importActual<typeof import("@/manual")>("@/manual");
  return { ...actual, getTopic: vi.fn(actual.getTopic) };
});

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

describe("HelpSheet", () => {
  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
  });

  it("renders nothing while no topic is open", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the topic's title, summary, and body once opened", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    const topic = getTopic("ko", "getting-started")!;
    expect(screen.getByRole("heading", { name: topic.title, level: 2 })).toBeInTheDocument();
    expect(screen.getByText(topic.summary)).toBeInTheDocument();
    // Content-agnostic: the first h2 of the real topic body is rendered inside the sheet.
    const firstH2 = renderTopic(topic.body, "ko").headings.find((h) => h.level === 2)!;
    expect(screen.getByRole("heading", { name: firstH2.text, level: 2 })).toBeInTheDocument();
  });

  it("renders a since badge when the topic defines one", () => {
    const fixtureTopic: Topic = {
      id: "fixture-since",
      title: "고정 주제",
      section: "setup",
      order: 1,
      summary: "요약",
      since: "9.9.9",
      keywords: [],
      screens: [],
      body: "Body.",
    };
    vi.mocked(getTopic).mockImplementationOnce(() => fixtureTopic);

    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "fixture-since" });
    });

    expect(screen.getByText("v9.9.9 이상")).toBeInTheDocument();
  });

  it("renders the firmware note when the topic has one", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "device-files" });
    });

    const topic = getTopic("ko", "device-files")!;
    expect(screen.getByText(topic.firmware!)).toBeInTheDocument();
  });

  it("Esc closes the sheet via the shared Dialog", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useHelpStore.getState().topicId).toBeNull();
  });

  it("Esc while the sheet is open does not also open the stop-all confirm dialog", () => {
    render(
      <MemoryRouter>
        <StopAllButton />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "정지" })).not.toBeInTheDocument();
  });

  it("a manual: link inside the body closes the sheet and navigates to /manual/<id>", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    // Dialog portals to document.body, so the link lives outside RTL's own `container`.
    const candidates = document.querySelectorAll<HTMLElement>('[data-manual-link="server-setup"]');
    const link = Array.from(candidates).find((el) => el.dataset.manualAnchor === "api-키")!;
    fireEvent.click(link);

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/server-setup?h=api-키");
  });

  it("a bare #anchor link scrolls to its heading inside the sheet, leaving it open and the URL alone", () => {
    // `[API 키](#api-키)` renders as <a href="#api-키">; left to the browser it would set
    // location.hash to a route no <Route> matches and blank the window.
    Element.prototype.scrollIntoView = vi.fn();
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );
    act(() => {
      useHelpStore.getState().open({ topicId: "server-setup" });
    });
    const link = document.querySelector<HTMLAnchorElement>('.manual-prose a[href="#api-키"]')!;

    const notCanceled = fireEvent.click(link);

    expect(notCanceled).toBe(false);
    expect(useHelpStore.getState().topicId).toBe("server-setup");
    expect(window.location.hash).toBe("");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    expect(scrolled.map((element) => element.id)).toEqual(["api-키"]);
    expect(scrolled[0].closest(".manual-prose")).toBe(link.closest(".manual-prose"));
  });

  it("'매뉴얼에서 열기' closes the sheet and navigates to the topic's manual page", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    fireEvent.click(screen.getByRole("button", { name: "매뉴얼에서 열기" }));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/getting-started");
  });

  it("opens with focus on the heading, not on a content link, and scrolled to the top", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    const topic = getTopic("ko", "getting-started")!;
    const heading = screen.getByRole("heading", { name: topic.title, level: 2 });
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement?.tagName).not.toBe("A");
  });

  it("resets the content scroll position when switching topics while open", () => {
    render(
      <MemoryRouter>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    const scrollContainer = document.querySelector(".manual-prose.overflow-y-auto") as HTMLElement;
    scrollContainer.scrollTop = 150;

    act(() => {
      useHelpStore.getState().open({ topicId: "device-power" });
    });

    expect(scrollContainer.scrollTop).toBe(0);
  });

  it("'닫기' closes the sheet without navigating", () => {
    render(
      <MemoryRouter>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });

    fireEvent.click(screen.getByRole("button", { name: "닫기" }));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/");
  });
});
