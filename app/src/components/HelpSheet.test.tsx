import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { HelpSheet } from "./HelpSheet";
import i18n from "@/i18n";
import { useHelpStore } from "@/stores/helpStore";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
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
      <MemoryRouter future={ROUTER_FUTURE}>
        <HelpSheet />
      </MemoryRouter>,
    );

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders the topic's title, summary, and body once opened", () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "device-files" });
    });

    const topic = getTopic("ko", "device-files")!;
    expect(screen.getByText(topic.firmware!)).toBeInTheDocument();
  });

  it("lists the real keyboard shortcuts (F1, Esc, Space and the screen-local ones) behind a 키보드 단축키 toggle", () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <HelpSheet />
      </MemoryRouter>,
    );

    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    fireEvent.click(screen.getByRole("button", { name: "키보드 단축키" }));

    const dialog = screen.getByRole("dialog");
    const keys = Array.from(dialog.querySelectorAll("dt")).map((dt) =>
      Array.from(dt.querySelectorAll("kbd"))
        .map((kbd) => kbd.textContent)
        .join("+"),
    );
    // `shell/shortcuts.ts` order: global, device detail, serial monitor, operating hours, wizard.
    expect(keys).toEqual([
      "F1", "?", "Esc", "Space",
      "1–4", "[+]",
      "Ctrl+F", "Enter", "F3", "P", "Alt+L",
      "Ctrl+Z",
      "Alt+←", "Esc",
    ]);
    expect(within(dialog).getByText("현재 화면 도움말 (대화상자가 열려 있으면 동작 안 함)")).toBeInTheDocument();
    expect(within(dialog).getByText(/^전체 정지 확인 창 열기 \(입력 중이거나 대화상자가 열려 있으면 동작 안 함/)).toBeInTheDocument();
    expect(within(dialog).getByText(/^대시보드: 장치 카드를 선택\(Tab\)한 뒤 Space: 재생\/일시정지, Enter: 상세 화면, 방향키/)).toBeInTheDocument();
  });

  it("Esc closes the sheet via the shared Dialog", () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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
      <MemoryRouter future={ROUTER_FUTURE}>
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

  describe("opened at an anchor", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const sheetBody = () => document.querySelector(".manual-prose.overflow-y-auto") as HTMLElement;
    const scrolledIds = () =>
      (vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[]).map((element) => element.id);

    it("scrolls the heading inside the sheet into view and flashes it for 2 s", () => {
      vi.useFakeTimers();
      Element.prototype.scrollIntoView = vi.fn();
      render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <HelpSheet />
        </MemoryRouter>,
      );

      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
      });

      expect(scrolledIds()).toEqual(["api-키"]);
      expect(vi.mocked(Element.prototype.scrollIntoView).mock.calls[0][0]).toEqual({ block: "start" });
      const heading = vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0] as HTMLElement;
      expect(sheetBody().contains(heading)).toBe(true);
      expect(heading).toHaveClass("manual-heading-flash");

      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(heading).not.toHaveClass("manual-heading-flash");
    });

    it("finds the heading in the sheet, not an element with the same id elsewhere in the document", () => {
      Element.prototype.scrollIntoView = vi.fn();
      const decoy = document.createElement("h2");
      decoy.id = "api-키";
      document.body.prepend(decoy);
      try {
        render(
          <MemoryRouter future={ROUTER_FUTURE}>
            <HelpSheet />
          </MemoryRouter>,
        );
        act(() => {
          useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
        });

        const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
        expect(scrolled).toHaveLength(1);
        expect(scrolled[0]).not.toBe(decoy);
        expect(decoy).not.toHaveClass("manual-heading-flash");
      } finally {
        decoy.remove();
      }
    });

    it("re-scrolls and re-flashes when the same topic and anchor are opened again", () => {
      Element.prototype.scrollIntoView = vi.fn();
      render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <HelpSheet />
        </MemoryRouter>,
      );
      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
      });
      const heading = vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0] as HTMLElement;
      heading.classList.remove("manual-heading-flash");

      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
      });

      expect(scrolledIds()).toEqual(["api-키", "api-키"]);
      expect(heading).toHaveClass("manual-heading-flash");
    });

    it("an unknown anchor just opens at the top", () => {
      Element.prototype.scrollIntoView = vi.fn();
      render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <HelpSheet />
        </MemoryRouter>,
      );
      act(() => {
        useHelpStore.getState().open({ topicId: "getting-started" });
      });
      sheetBody().scrollTop = 150;

      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "no-such-heading" });
      });

      expect(screen.getByRole("dialog")).toBeInTheDocument();
      expect(scrolledIds()).toEqual([]);
      expect(sheetBody().scrollTop).toBe(0);
    });

    it("closing removes the flash and clears the anchor", () => {
      Element.prototype.scrollIntoView = vi.fn();
      render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <HelpSheet />
        </MemoryRouter>,
      );
      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
      });
      const heading = vi.mocked(Element.prototype.scrollIntoView).mock.contexts[0] as HTMLElement;

      fireEvent.click(screen.getByRole("button", { name: "닫기" }));

      expect(heading).not.toHaveClass("manual-heading-flash");
      expect(useHelpStore.getState().anchor).toBeNull();
    });

    it("'매뉴얼에서 열기' keeps the anchor as a ?h= that decodes back to the Korean heading id", () => {
      Element.prototype.scrollIntoView = vi.fn();
      render(
        <MemoryRouter future={ROUTER_FUTURE}>
          <LocationProbe />
          <HelpSheet />
        </MemoryRouter>,
      );
      act(() => {
        useHelpStore.getState().open({ topicId: "server-setup", anchor: "api-키" });
      });

      fireEvent.click(screen.getByRole("button", { name: "매뉴얼에서 열기" }));

      const [pathname, search] = screen.getByTestId("location").textContent!.split("?");
      expect(pathname).toBe("/manual/server-setup");
      expect(new URLSearchParams(search).get("h")).toBe("api-키");
    });
  });

  it("'닫기' closes the sheet without navigating", () => {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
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

/**
 * Leaving the operating-hours page unmounts it and `reset()`s its store, so a link in the sheet that
 * navigates away used to drop schedule edits that were never pushed to the server, silently. With
 * edits on screen the sheet asks first, and stays open underneath the question.
 */
describe("HelpSheet — unsaved operating-hours edits", () => {
  const CONFIRM_TITLE = "저장하지 않은 변경이 있어요";
  /** The NOTE at the top of the operating-hours topic: a `manual:` link to its own send section. */
  const NOTE_LINK = '[data-manual-link="operating-hours"][data-manual-anchor="장치에-보내기"]';

  afterEach(async () => {
    useOperatingHoursStore.getState().reset();
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  /** Monday's open time changed on screen and nothing saved — what typing into a row leaves behind. */
  function editMonday() {
    act(() => {
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 600 });
    });
  }

  function mondayOpensAt() {
    return useOperatingHoursStore.getState().serverDays.find((day) => day.dayKey === "MON")?.openMinutes;
  }

  function openSheet(topicId = "operating-hours") {
    render(
      <MemoryRouter future={ROUTER_FUTURE}>
        <LocationProbe />
        <HelpSheet />
      </MemoryRouter>,
    );
    act(() => {
      useHelpStore.getState().open({ topicId });
    });
  }

  function noteLink() {
    return document.querySelector<HTMLElement>(NOTE_LINK)!;
  }

  /** What pressing a link does in a browser: it takes focus, then the click lands. */
  function press(element: HTMLElement) {
    element.focus();
    fireEvent.click(element);
  }

  const question = () => screen.queryByRole("dialog", { name: CONFIRM_TITLE });

  it("asks before a manual: link leaves the page, and changes nothing until it is answered", () => {
    editMonday();
    openSheet();

    press(noteLink());

    const dialog = screen.getByRole("dialog", { name: CONFIRM_TITLE });
    expect(
      within(dialog).getByText("이동하면 서버로 전송하지 않은 운영시간 수정 내용이 사라져요. 이동할까요?"),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "이동" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "취소" })).toBeInTheDocument();
    // Still on the page, and the sheet still open underneath the question.
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
  });

  it("opens with the default focus on 취소, not on 이동", () => {
    editMonday();
    openSheet();

    press(noteLink());

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "취소" }));
  });

  it("취소 keeps the user where they were: edits intact, sheet open, focus back on the link", () => {
    editMonday();
    openSheet();
    const link = noteLink();
    press(link);

    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(question()).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(mondayOpensAt()).toBe(600);
    expect(document.activeElement).toBe(link);
  });

  it("asks again on the next click after a 취소", () => {
    editMonday();
    openSheet();
    press(noteLink());
    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    press(noteLink());

    expect(question()).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("이동 leaves as before: the sheet closes and the manual opens at the linked heading", () => {
    editMonday();
    openSheet();
    press(noteLink());

    fireEvent.click(screen.getByRole("button", { name: "이동" }));

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/operating-hours?h=장치에-보내기");
  });

  it("does not ask when nothing is unsaved: the link navigates at once", () => {
    openSheet();

    press(noteLink());

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/operating-hours?h=장치에-보내기");
  });

  it("checks for unsaved edits when the link is pressed, not when the sheet was opened", () => {
    openSheet();
    editMonday();
    press(noteLink());
    expect(question()).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    act(() => {
      useOperatingHoursStore.getState().setServerDay("MON", { openMinutes: 540 });
    });
    press(noteLink());

    expect(question()).not.toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/operating-hours?h=장치에-보내기");
  });

  it("Escape answers the question with 취소 and closes nothing else, until the next Escape", () => {
    editMonday();
    openSheet();
    const link = noteLink();
    press(link);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(question()).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(mondayOpensAt()).toBe(600);
    expect(document.activeElement).toBe(link);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(useHelpStore.getState().topicId).toBeNull();
  });

  it("a click outside the question is a 취소 too, and does not close the sheet behind it", () => {
    editMonday();
    openSheet();
    const link = noteLink();
    press(link);
    // The dimmed backdrop is the panel's previous sibling inside the dialog's overlay.
    const backdrop = screen.getByRole("dialog", { name: CONFIRM_TITLE }).previousElementSibling!;

    fireEvent.click(backdrop);

    expect(question()).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    expect(mondayOpensAt()).toBe(600);
    expect(document.activeElement).toBe(link);
  });

  it("keeps Tab inside the question: 취소 and 이동 are reachable, the sheet behind them is not", () => {
    editMonday();
    openSheet();
    press(noteLink());
    const cancel = screen.getByRole("button", { name: "취소" });
    const leave = screen.getByRole("button", { name: "이동" });

    // Tab from 취소 to 이동 is the browser's own move; the sheet's trap must not cancel it.
    expect(fireEvent.keyDown(cancel, { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(cancel);

    leave.focus();
    fireEvent.keyDown(leave, { key: "Tab" });
    expect(document.activeElement).toBe(cancel);

    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(leave);
  });

  it("never asks for a bare #anchor link: it scrolls in place, unsaved edits or not", () => {
    Element.prototype.scrollIntoView = vi.fn();
    editMonday();
    openSheet("server-setup");
    const link = document.querySelector<HTMLAnchorElement>('.manual-prose a[href="#api-키"]')!;

    press(link);

    expect(question()).not.toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(useHelpStore.getState().topicId).toBe("server-setup");
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
    const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
    expect(scrolled.map((element) => element.id)).toEqual(["api-키"]);
  });

  it("guards '매뉴얼에서 열기' the same way", () => {
    editMonday();
    openSheet();
    const button = screen.getByRole("button", { name: "매뉴얼에서 열기" });

    press(button);

    expect(question()).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);

    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(useHelpStore.getState().topicId).toBe("operating-hours");
    expect(document.activeElement).toBe(button);

    press(button);
    fireEvent.click(screen.getByRole("button", { name: "이동" }));

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual/operating-hours");
  });

  it("asks in English in an English UI", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    editMonday();
    openSheet();

    press(noteLink());

    const dialog = screen.getByRole("dialog", { name: "You have unsaved changes" });
    expect(
      within(dialog).getByText(
        "If you leave, the operating-hours edits you haven't pushed to the server will be lost. Leave anyway?",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Leave" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
});
