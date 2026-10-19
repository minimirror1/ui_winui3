import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ReleaseNotesPage } from "./ReleaseNotesPage";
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
    <MemoryRouter>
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
    getAppVersion.mockResolvedValue("1.1.19");
    renderPage();
    await flushIpc();

    const list = screen.getByRole("list", { name: "release-versions" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(releaseNotes.length);
    items.forEach((item, index) => {
      expect(item).toHaveTextContent(releaseNotes[index].displayVersion);
    });
  });

  it("defaults the selection to the release note matching the running app version", async () => {
    getAppVersion.mockResolvedValue("1.1.19");
    renderPage();
    await flushIpc();

    expect(screen.getByText(releaseNotes[0].headline)).toBeInTheDocument();
    expect(screen.getByText("현재 설치됨")).toBeInTheDocument();
  });

  it("falls back to the latest release note when the app version can't be read", async () => {
    getAppVersion.mockRejectedValue(new Error("no tauri backend"));
    renderPage();
    await flushIpc();

    expect(screen.getByText(releaseNotes[0].headline)).toBeInTheDocument();
    expect(screen.queryByText("현재 설치됨")).not.toBeInTheDocument();
  });

  it("shows no installed badge for a version that isn't the running app version", async () => {
    getAppVersion.mockResolvedValue("1.1.19");
    renderPage();
    await flushIpc();

    const olderVersion = releaseNotes[releaseNotes.length - 1];
    fireEvent.click(screen.getByText(olderVersion.displayVersion));

    expect(screen.getByText(olderVersion.headline)).toBeInTheDocument();
    expect(screen.queryByText("현재 설치됨")).not.toBeInTheDocument();
  });

  it("selecting a version shows its items", async () => {
    getAppVersion.mockResolvedValue("1.1.19");
    renderPage();
    await flushIpc();

    const target = releaseNotes[2];
    fireEvent.click(screen.getByText(target.displayVersion));

    expect(screen.getByText(target.headline)).toBeInTheDocument();
    expect(screen.getByText(target.items[0].title)).toBeInTheDocument();
    expect(screen.getByText(target.items[0].body)).toBeInTheDocument();
  });
});
