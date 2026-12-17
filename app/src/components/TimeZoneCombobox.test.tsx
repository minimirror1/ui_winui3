import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { Dialog } from "@/components/ui/dialog";
import { TimeZoneCombobox } from "./TimeZoneCombobox";

function Harness({
  initial = "Asia/Seoul",
  currentCountry = "KR",
  onChange,
}: {
  initial?: string;
  currentCountry?: string;
  onChange?: (timeZoneId: string) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TimeZoneCombobox
      aria-label="시간대"
      value={value}
      currentCountry={currentCountry}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
    />
  );
}

const type = (input: HTMLElement, text: string) => fireEvent.change(input, { target: { value: text } });
const optionNames = () => screen.getAllByRole("option").map((option) => option.textContent);

describe("TimeZoneCombobox", () => {
  beforeEach(() => {
    // January: New York on standard time (UTC-5).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(Date.UTC(2026, 0, 15, 12)));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("is a closed combobox showing the selected zone's label", () => {
    render(<Harness initial="America/New_York" currentCountry="US" />);
    const input = screen.getByRole("combobox", { name: "시간대" });

    expect(input).toHaveValue("미국 · 뉴욕 (UTC-5)");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(input).not.toHaveAttribute("aria-controls");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("opens on ArrowDown with the current country's zones first and a capped list", () => {
    render(<Harness initial="America/New_York" currentCountry="US" />);
    const input = screen.getByLabelText("시간대");

    fireEvent.keyDown(input, { key: "ArrowDown" });

    const listbox = screen.getByRole("listbox", { name: "시간대 후보" });
    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", listbox.id);
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(50);
    expect(options[0]).toHaveTextContent("미국 · 뉴욕 (UTC-5)");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(screen.getByText(/개 더 있습니다\. 계속 입력해 좁혀 보십시오\./)).toBeInTheDocument();
  });

  it("typing only a country lists that country's zones with their cities", () => {
    render(<Harness />);
    const input = screen.getByLabelText("시간대");

    type(input, "미국");

    expect(input).toHaveValue("미국");
    const names = optionNames();
    expect(names.slice(0, 4)).toEqual([
      "미국 · 뉴욕 (UTC-5)",
      "미국 · 시카고 (UTC-6)",
      "미국 · 덴버 (UTC-7)",
      "미국 · 로스앤젤레스 (UTC-8)",
    ]);
    expect(names.filter((name) => name?.startsWith("미국 · ")).length).toBeGreaterThan(20);
  });

  it("finds a city typed in Korean or English", () => {
    render(<Harness />);
    const input = screen.getByLabelText("시간대");

    type(input, "도쿄");
    expect(optionNames()).toEqual(["일본 (UTC+9)"]);

    type(input, "sao paulo");
    expect(optionNames()[0]).toBe("브라질 · 상파울루 (UTC-3)");
  });

  it("picks with the arrow keys and Enter, then shows the new label", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("시간대");

    type(input, "미국");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("America/New_York");
    expect(input).toHaveValue("미국 · 뉴욕 (UTC-5)");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("jumps with Home/End, and Enter without a highlight picks the first match", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("시간대");

    type(input, "미국");
    fireEvent.keyDown(input, { key: "End" });
    const options = screen.getAllByRole("option");
    expect(input).toHaveAttribute("aria-activedescendant", options[options.length - 1].id);
    fireEvent.keyDown(input, { key: "Home" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);

    type(input, "new york");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("America/New_York");
  });

  it("picks on click", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("시간대");

    type(input, "Singapore");
    fireEvent.click(screen.getByRole("option", { name: "싱가포르 (UTC+8)" }));

    expect(onChange).toHaveBeenCalledWith("Asia/Singapore");
    expect(input).toHaveValue("싱가포르 (UTC+8)");
  });

  it("says so when nothing matches", () => {
    render(<Harness />);
    const input = screen.getByLabelText("시간대");

    type(input, "qqqzzz");

    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText("일치하는 항목이 없습니다")).toBeInTheDocument();
    expect(input).toHaveAccessibleDescription("일치하는 항목이 없습니다");
  });

  it("Escape closes the list and restores the label without picking; blur does the same", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("시간대");

    type(input, "도쿄");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input).toHaveValue("대한민국 (UTC+9)");

    type(input, "도쿄");
    fireEvent.blur(input);
    expect(input).toHaveValue("대한민국 (UTC+9)");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes only the list, not the surrounding dialog, on the first Escape", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <Harness />
      </Dialog>,
    );
    const input = screen.getByLabelText("시간대");
    type(input, "도쿄");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
