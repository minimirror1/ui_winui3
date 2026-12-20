import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { makeOverride, makeSnapshot } from "@/test/dateOverrideFixtures";
import { HoursTab } from "./HoursTab";

vi.mock("@/routes/operating-hours", () => ({ default: () => <input aria-label="weekly edit" /> }));

const Location = () => <output>{useLocation().search}</output>;
const search = () => document.querySelector("output")?.textContent;
const tab = (name: RegExp) => screen.getByRole("tab", { name });

async function show(url: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <HoursTab />
        <Location />
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  useDateOverrideStore.setState({
    snapshot: makeSnapshot({ overrides: [makeOverride(), makeOverride({ id: "off", enabled: false })] }),
  });
});

describe("운영시간's two views", () => {
  it("opens on the weekly schedule, with the open overrides counted on the other tab", async () => {
    await show("/setup/hours");
    expect(tab(/주간 스케줄/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/날짜별 예외/)).toHaveTextContent("날짜별 예외1");
    expect(screen.getByText(/이 PC에 연결된 장치에만 적용됩니다/)).toBeInTheDocument();
  });

  it("opens on the overrides by URL, at the one it names", async () => {
    await show("/setup/hours?view=overrides&override=xmas");
    expect(tab(/날짜별 예외/)).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("table", { name: /장치 상태/ })).toBeInTheDocument();
  });

  it("moves with the arrow keys and puts the view in the URL", async () => {
    await show("/setup/hours");
    act(() => tab(/주간 스케줄/).focus());
    fireEvent.keyDown(tab(/주간 스케줄/), { key: "ArrowRight" });
    expect(tab(/날짜별 예외/)).toHaveFocus();
    expect(search()).toBe("?view=overrides");
    fireEvent.keyDown(tab(/날짜별 예외/), { key: "ArrowLeft" });
    expect(search()).toBe("?view=weekly");
  });

  it("keeps the weekly view's input through a look at the overrides", async () => {
    await show("/setup/hours");
    fireEvent.change(screen.getByLabelText("weekly edit"), { target: { value: "10:15" } });
    fireEvent.click(tab(/날짜별 예외/));
    expect(screen.getByLabelText("weekly edit")).not.toBeVisible();
    fireEvent.click(tab(/주간 스케줄/));
    expect(screen.getByLabelText("weekly edit")).toHaveValue("10:15");
  });
});
