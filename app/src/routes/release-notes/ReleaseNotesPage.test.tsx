import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ROUTER_FUTURE } from "@/routerFuture";
import { ReleaseNotesPage } from "./ReleaseNotesPage";
import i18n from "@/i18n";
import { releaseNotes } from "@/data/release-notes";

const getAppVersion = vi.fn();

vi.mock("@/ipc/app", () => ({
  getAppVersion: (...args: unknown[]) => getAppVersion(...args),
}));

/** Flushes the resolved/rejected `app_version` IPC call. */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

function renderPage() {
  return render(
    <MemoryRouter future={ROUTER_FUTURE}>
      <ReleaseNotesPage />
    </MemoryRouter>,
  );
}

describe("ReleaseNotesPage", () => {
  beforeEach(() => {
    getAppVersion.mockReset();
  });

  afterEach(() => {
    getAppVersion.mockReset();
  });

  it("renders every version in the list, newest first", async () => {
    getAppVersion.mockResolvedValue("1.1.20");
    renderPage();
    await flushIpc();

    const list = screen.getByRole("list", { name: "릴리스 버전 목록" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(releaseNotes.length);
    items.forEach((item, index) => {
      expect(item).toHaveTextContent(releaseNotes[index].displayVersion);
    });
  });

  it("defaults the selection to the release note matching the running app version", async () => {
    getAppVersion.mockResolvedValue("1.1.20");
    renderPage();
    await flushIpc();

    expect(screen.getByText(releaseNotes[0].headline.ko)).toBeInTheDocument();
    expect(screen.getByText("현재 설치됨")).toBeInTheDocument();
  });

  it("falls back to the latest release note when the app version can't be read", async () => {
    getAppVersion.mockRejectedValue(new Error("no tauri backend"));
    renderPage();
    await flushIpc();

    expect(screen.getByText(releaseNotes[0].headline.ko)).toBeInTheDocument();
    expect(screen.queryByText("현재 설치됨")).not.toBeInTheDocument();
  });

  it("shows no installed badge for a version that isn't the running app version", async () => {
    getAppVersion.mockResolvedValue("1.1.20");
    renderPage();
    await flushIpc();

    const olderVersion = releaseNotes[releaseNotes.length - 1];
    fireEvent.click(screen.getByText(olderVersion.displayVersion));

    expect(screen.getByText(olderVersion.headline.ko)).toBeInTheDocument();
    expect(screen.queryByText("현재 설치됨")).not.toBeInTheDocument();
  });

  it("selecting a version shows its items", async () => {
    getAppVersion.mockResolvedValue("1.1.20");
    renderPage();
    await flushIpc();

    const target = releaseNotes[2];
    fireEvent.click(screen.getByText(target.displayVersion));

    expect(screen.getByText(target.headline.ko)).toBeInTheDocument();
    expect(screen.getByText(target.items[0].title.ko)).toBeInTheDocument();
    expect(screen.getByText(target.items[0].body.ko)).toBeInTheDocument();
  });

  it.each(["en", "zh"] as const)("shows the %s text of the selected note when the UI language is %s", async (lang) => {
    getAppVersion.mockResolvedValue("1.1.20");
    await act(async () => {
      await i18n.changeLanguage(lang);
    });
    try {
      renderPage();
      await flushIpc();

      const target = releaseNotes[2];
      fireEvent.click(screen.getByText(target.displayVersion));

      expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(target.headline[lang]);
      for (const item of target.items) {
        expect(screen.getByText(item.title[lang])).toBeInTheDocument();
        expect(screen.getByText(item.body[lang])).toBeInTheDocument();
      }
      expect(screen.queryByText(target.headline.ko)).not.toBeInTheDocument();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("renders the 1.1.20 note in Chinese", async () => {
    getAppVersion.mockResolvedValue("1.1.20");
    await act(async () => {
      await i18n.changeLanguage("zh");
    });
    try {
      renderPage();
      await flushIpc();

      expect(screen.getByText("应用会自行检查并安装已签名的新版本。")).toBeInTheDocument();
      expect(screen.getByText("远程自动更新")).toBeInTheDocument();
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });
});
