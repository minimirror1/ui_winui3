import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { SetupPage } from "./SetupPage";
import { useHelpStore } from "@/stores/helpStore";
import { getTopic, getTopicForScreen } from "@/manual";

// Flushes the rejected IPC promises the mounted pages fire when rendering outside a Tauri
// webview, so later assertions don't trip React's act() warning.
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

function LocationProbe() {
  return <output aria-label="path">{useLocation().pathname}</output>;
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/setup/:section" element={<SetupPage />} />
        <Route path="/setup/server/connect" element={<SetupPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

describe("SetupPage", () => {
  afterEach(() => {
    useHelpStore.getState().close();
  });

  it("mounts the Connection tab at /setup/connection", async () => {
    renderAt("/setup/connection");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
    // The 고급 fold moved to the Diagnostics page (§A3) — no longer duplicated here.
    expect(screen.queryByRole("button", { name: "고급" })).not.toBeInTheDocument();
  });

  it("mounts the Server tab at /setup/server", async () => {
    renderAt("/setup/server");
    await flushIpc();

    expect(await screen.findByText("아직 매장 서버에 연결되지 않았습니다")).toBeInTheDocument();
  });

  it("mounts the setup wizard at /setup/server/connect under the 매장/서버 tab", async () => {
    renderAt("/setup/server/connect");

    expect(await screen.findByRole("heading", { name: "이 PC를 매장 서버에 연결합니다" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "매장/서버" })).toHaveAttribute("aria-current", "page");
  });

  it("passes main's height down to the wizard only on the wizard route, so only the wizard body scrolls", async () => {
    const { container, unmount } = renderAt("/setup/server/connect");
    const heading = await screen.findByRole("heading", { name: "이 PC를 매장 서버에 연결합니다" });
    const page = container.querySelector("[data-sticky-header]")!.parentElement!;
    expect(page).toHaveClass("flex", "h-full", "flex-col");
    // page → wizard wrapper (fills the rest) → card (hugs content, may shrink).
    const card = heading.closest("[data-wizard-card]")!;
    expect(card.parentElement!.parentElement).toBe(page);
    expect(card.parentElement).toHaveClass("flex-1", "flex-col", "min-h-64");
    expect(card).toHaveClass("min-h-0", "flex-col");
    expect(card.className).not.toMatch(/dvh/);
    // Title + tabs sit in the card's centred column, so the tab underline is exactly as wide as the card (t19-c27b).
    const header = container.querySelector("[data-sticky-header]")!;
    for (const cls of ["mx-auto", "w-full", "max-w-3xl"]) {
      expect(header).toHaveClass(cls);
      expect(card.parentElement).toHaveClass(cls);
    }
    unmount();

    // Other tabs keep normal flow (they may scroll main, and the sticky header needs an unbounded parent).
    const other = renderAt("/setup/server");
    await flushIpc();
    const flow = other.container.querySelector("[data-sticky-header]")!.parentElement!;
    expect(flow).toHaveClass("space-y-4");
    expect(flow).not.toHaveClass("h-full");
    expect(other.container.querySelector("[data-sticky-header]")).not.toHaveClass("max-w-3xl");
  });

  it("mounts the Hours tab at /setup/hours", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    expect(screen.getByText("서버 마스터 스케줄")).toBeInTheDocument();
    expect(screen.getByText("장치 저장 스케줄")).toBeInTheDocument();
  });

  it("puts the explicit schedule send buttons on the Hours tab, off until the server schedule loads, with no countdown badge", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    // The only way a schedule reaches a device now is these two buttons — see
    // `test/no-auto-operating-hours-send.test.ts`. There is no Tauri backend here, so the server
    // load fails and the buttons stay off: all the editor has to offer is the default rows.
    await waitFor(() =>
      expect(screen.getByText(/서버 운영시간을 확인하지 못해 장치로 보내지 않습니다/)).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: /이 장치에 보내기$/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /전체 전송$/ })).toBeDisabled();
    expect(screen.queryByText(/자동 동기화/)).not.toBeInTheDocument();
  });

  it("links the Hours tab's 도움말 button to the topic that explains how to send a schedule", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    const topicId = useHelpStore.getState().topicId;
    expect(topicId).toBe("operating-hours");
    expect(getTopic("ko", topicId!)?.body).toContain("이 장치에 보내기");
  });

  it("mounts the App tab at /setup/app", async () => {
    renderAt("/setup/app");
    await flushIpc();

    expect(screen.getByText("앱 설정")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "릴리스 노트 · 업데이트 확인" })).toBeInTheDocument();
  });

  it("mounts the Wallpaper tab as the fifth tab at /setup/wallpaper", async () => {
    renderAt("/setup/wallpaper");
    await flushIpc();

    const tabs = within(screen.getByRole("navigation", { name: "설정 구역" })).getAllByRole("link");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["연결", "매장/서버", "운영시간", "앱", "바탕화면", "로컬 웹 제어"]);
    expect(tabs[4]).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { name: "PC 바탕화면" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "휴대폰에서 사진 올리기" })).toBeInTheDocument();
    // Its ? opens the wallpaper topic, not another tab's.
    fireEvent.click(screen.getByRole("button", { name: "도움말" }));
    const topicId = useHelpStore.getState().topicId;
    expect(topicId).toBe("wallpaper");
    expect(topicId).toBe(getTopicForScreen("ko", "setup/wallpaper")?.id);
  });

  it("opens the LAN web topic from the ? button at /setup/lan-web", async () => {
    renderAt("/setup/lan-web");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    const topicId = useHelpStore.getState().topicId;
    expect(topicId).toBe("lan-web");
    expect(topicId).toBe(getTopicForScreen("ko", "setup/lan-web")?.id);
  });

  it("redirects an unknown section to /setup/connection", async () => {
    renderAt("/setup/bogus");
    await flushIpc();

    expect(screen.getByText("연결 설정")).toBeInTheDocument();
  });

  it("marks only the current section's tab as aria-current", async () => {
    renderAt("/setup/server");
    await flushIpc();

    expect(screen.getByRole("link", { name: "매장/서버" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "연결" })).not.toHaveAttribute("aria-current");
  });

  it.each(["connection", "server", "hours", "app", "wallpaper"])(
    "keeps the title and tab bar in one sticky, opaque header above the %s tab's content (sched-audit S3)",
    async (section) => {
      renderAt(`/setup/${section}`);
      await flushIpc();

      const tabs = screen.getByRole("navigation", { name: "설정 구역" });
      const header = tabs.parentElement!;
      expect(header).toContainElement(screen.getByRole("heading", { level: 1, name: "설정" }));
      expect(header).toHaveClass("sticky", "-top-4", "-mt-4", "pt-4", "z-10", "bg-canvas");
      // Only the title and the tabs: the tab's own content scrolls under the header.
      expect(header.children).toHaveLength(2);
    },
  );

  it("renders a 도움말 button that opens help for the active section", async () => {
    renderAt("/setup/server");
    await flushIpc();

    fireEvent.click(screen.getByRole("button", { name: "도움말" }));

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "setup/server")?.id);
  });

  // Spec R3 (N5): another tab unmounts 운영시간 and drops edits never pushed, so the tab asks first.
  it("asks before another tab drops unsaved operating-hours edits: 취소 stays, 이동 leaves", async () => {
    renderAt("/setup/hours");
    await flushIpc();
    await waitFor(() => expect(screen.getByLabelText("월 오픈")).toBeEnabled());

    fireEvent.change(screen.getByLabelText("월 오픈"), { target: { value: "10:30" } });
    fireEvent.click(screen.getByRole("link", { name: "연결" }));

    const dialog = screen.getByRole("dialog", { name: "저장하지 않은 변경이 있습니다" });
    fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/hours");
    expect(screen.getByLabelText("월 오픈")).toHaveValue("10:30");

    fireEvent.click(screen.getByRole("link", { name: "연결" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "이동" }));
    await flushIpc();

    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/connection");
    expect(screen.getByText("연결 설정")).toBeInTheDocument();
  });

  it("switches tabs at once with nothing unsaved", async () => {
    renderAt("/setup/hours");
    await flushIpc();

    fireEvent.click(screen.getByRole("link", { name: "앱" }));
    await flushIpc();

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByLabelText("path")).toHaveTextContent("/setup/app");
  });
});
