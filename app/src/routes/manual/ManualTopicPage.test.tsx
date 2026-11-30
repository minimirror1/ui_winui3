import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import i18n from "@/i18n";
import { getAllTopics, getFirstTopicId, getTopic } from "@/manual";
import { buildManifest, flattenManifest } from "@/manual/manifest";
import ManualTopicPage from "./ManualTopicPage";

// Complements ManualPage.test.tsx (tree, ?h= scroll, search, highlight, guides): routing, the
// previous/next links, the heading TOC's own buttons, badges and the language switch.

function LocationProbe() {
  const location = useLocation();
  return <output aria-label="location">{location.pathname + location.search}</output>;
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

const location = () => screen.getByRole("status", { name: "location" }).textContent;
const title = () => screen.getByRole("heading", { level: 1 }).textContent;
const order = (lang: "ko" | "en") => flattenManifest(buildManifest(getAllTopics(lang)));

beforeEach(async () => {
  Element.prototype.scrollIntoView = vi.fn();
  await act(async () => {
    await i18n.changeLanguage("ko");
  });
});

afterEach(async () => {
  await act(async () => {
    await i18n.changeLanguage("ko");
  });
});

describe("ManualTopicPage — routing", () => {
  it("renders the topic named by the route", () => {
    renderAt("/manual/operating-hours");

    expect(title()).toBe(getTopic("ko", "operating-hours")!.title);
  });

  it("an unknown topic id replaces the URL with the first topic", () => {
    renderAt("/manual/no-such-topic");

    const first = getFirstTopicId("ko")!;
    expect(location()).toBe(`/manual/${first}`);
    expect(title()).toBe(getTopic("ko", first)!.title);
  });
});

describe("ManualTopicPage — previous / next", () => {
  it("the first topic has only 다음, naming the next topic, and following it renders that topic", () => {
    const [first, second, third] = order("ko");
    renderAt(`/manual/${first.id}`);

    expect(screen.queryByRole("link", { name: /^← 이전/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("link", { name: `다음: ${second.title} →` }));

    expect(location()).toBe(`/manual/${second.id}`);
    expect(title()).toBe(second.title);
    expect(screen.getByRole("link", { name: `← 이전: ${first.title}` })).toHaveAttribute("href", `/manual/${first.id}`);
    expect(screen.getByRole("link", { name: `다음: ${third.title} →` })).toHaveAttribute("href", `/manual/${third.id}`);
  });

  it("the last topic has only 이전", () => {
    const flat = order("ko");
    const last = flat[flat.length - 1];
    renderAt(`/manual/${last.id}`);

    expect(screen.getByRole("link", { name: `← 이전: ${flat[flat.length - 2].title}` })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^다음:/ })).not.toBeInTheDocument();
  });
});

describe("ManualTopicPage — heading TOC", () => {
  it("lists the article's headings as buttons whose targets exist; picking one adds ?h=", () => {
    renderAt("/manual/getting-started");

    const toc = screen.getByRole("button", { name: "왼쪽 메뉴" });
    const heading = screen.getByRole("heading", { name: "왼쪽 메뉴" });
    expect(heading.id).not.toBe("");
    fireEvent.click(toc);

    expect(location()).toBe(`/manual/getting-started?h=${heading.id}`);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(heading);
  });
});

describe("ManualTopicPage — badges", () => {
  it("a topic with `since` shows the version badge", () => {
    renderAt("/manual/device-power");

    expect(screen.getByText(`v${getTopic("ko", "device-power")!.since} 이상`, { selector: "span" })).toBeInTheDocument();
  });

  it("a topic with `firmware` shows the firmware note", () => {
    renderAt("/manual/device-files");

    const note = screen.getByText("펌웨어 안내:").closest("p")!;
    expect(note).toHaveTextContent(getTopic("ko", "device-files")!.firmware!);
  });

  it("a topic with neither shows no badge", () => {
    renderAt("/manual/getting-started");

    // (Body callouts may carry their own version labels; the badge is the span under the title.)
    expect(screen.queryByText(/ 이상$/, { selector: "span" })).not.toBeInTheDocument();
    expect(screen.queryByText("펌웨어 안내:")).not.toBeInTheDocument();
  });
});

describe("ManualTopicPage — language", () => {
  it("switching the app language re-renders the same topic in English, chrome included, and back", async () => {
    const flat = order("en");
    const index = flat.findIndex((item) => item.id === "device-power");
    renderAt("/manual/device-power");
    expect(title()).toBe(getTopic("ko", "device-power")!.title);

    await act(async () => {
      await i18n.changeLanguage("en");
    });

    expect(title()).toBe(getTopic("en", "device-power")!.title);
    expect(screen.getByText("v1.1.9+", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `← Previous: ${flat[index - 1].title}` })).toBeInTheDocument();
    expect(location()).toBe("/manual/device-power");

    await act(async () => {
      await i18n.changeLanguage("ko");
    });
    expect(title()).toBe(getTopic("ko", "device-power")!.title);
  });

  it("renders the Chinese topic when the app is in Chinese", async () => {
    renderAt("/manual/troubleshooting");

    await act(async () => {
      await i18n.changeLanguage("zh");
    });

    expect(title()).toBe(getTopic("zh", "troubleshooting")!.title);
    expect(title()).toBe("故障排除");
    expect(location()).toBe("/manual/troubleshooting");
  });

  it("opens an English topic directly when the app is in English", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    renderAt("/manual/no-such-topic");

    const first = getFirstTopicId("en")!;
    expect(location()).toBe(`/manual/${first}`);
    expect(title()).toBe(getTopic("en", first)!.title);
    expect(within(screen.getByRole("article")).getByRole("link", { name: /^Next:/ })).toBeInTheDocument();
  });
});
