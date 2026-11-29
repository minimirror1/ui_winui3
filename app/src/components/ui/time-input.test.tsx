import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import koJson from "@/i18n/ko.json";
import { TimeInput24 } from "./time-input";

/** Owns the value like the panes do: the field shows what it was last given. */
function Controlled({
  initial = "",
  required,
  onChange,
  onInvalidChange,
}: {
  initial?: string;
  required?: boolean;
  onChange?: (value: string) => void;
  onInvalidChange?: (invalid: boolean) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TimeInput24
      aria-label="오픈"
      value={value}
      required={required}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      onInvalidChange={onInvalidChange}
    />
  );
}

function field(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "오픈" });
}

/** One keystroke at a time, at the end of the field — what the formatting sees while someone types. */
function typeChars(text: string) {
  for (const char of text) {
    fireEvent.change(field(), { target: { value: field().value + char } });
  }
}

function backspace() {
  fireEvent.input(field(), { target: { value: field().value.slice(0, -1) }, inputType: "deleteContentBackward" });
}

describe("TimeInput24", () => {
  it("is a 24-hour HH:MM text field: numeric keypad, five characters, the format in its description", () => {
    render(<Controlled initial="21:30" />);

    expect(field()).toHaveAttribute("type", "text");
    expect(field()).toHaveAttribute("inputMode", "numeric");
    expect(field()).toHaveAttribute("maxLength", "5");
    expect(field()).toHaveAttribute("placeholder", "HH:MM");
    expect(field()).toHaveValue("21:30");
    expect(field()).toHaveAccessibleDescription(koJson.TimeInput_FormatHint);
    expect(screen.queryByText(/오전|오후|AM|PM/)).not.toBeInTheDocument();
  });

  it("puts the colon in after two digits and passes the whole time on once, when it is complete", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    typeChars("13");
    expect(field()).toHaveValue("13:");
    typeChars("4");
    expect(field()).toHaveValue("13:4");
    expect(onChange).not.toHaveBeenCalled();
    typeChars("5");

    expect(field()).toHaveValue("13:45");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("13:45");
  });

  it("reads a first digit that cannot start an hour as 0X: typing 930 gives 09:30", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    typeChars("9");
    expect(field()).toHaveValue("09:");
    typeChars("30");

    expect(field()).toHaveValue("09:30");
    expect(onChange).toHaveBeenLastCalledWith("09:30");
  });

  it("splits pasted bare digits the same way (930 → 09:30, 1230 → 12:30)", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    fireEvent.change(field(), { target: { value: "930" } });
    expect(field()).toHaveValue("09:30");
    expect(onChange).toHaveBeenLastCalledWith("09:30");

    fireEvent.change(field(), { target: { value: "1230" } });
    expect(field()).toHaveValue("12:30");
    expect(onChange).toHaveBeenLastCalledWith("12:30");
  });

  it("pads a one-digit hour and minute on leaving the field (9:5 → 09:05)", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    fireEvent.change(field(), { target: { value: "9:5" } });
    expect(field()).toHaveValue("9:5");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(field());
    expect(field()).toHaveValue("09:05");
    expect(onChange).toHaveBeenCalledWith("09:05");
    expect(field()).not.toHaveAttribute("aria-invalid");
  });

  it("does not put the colon back while deleting", () => {
    render(<Controlled initial="09:30" />);

    backspace();
    backspace();
    backspace();
    expect(field()).toHaveValue("09");
    backspace();
    expect(field()).toHaveValue("0");
  });

  it.each(["2400", "2460", "12:60"])(
    "keeps %s as typed: not passed on, and marked invalid on leaving — never thrown away",
    (typed) => {
      const onChange = vi.fn();
      const onInvalidChange = vi.fn();
      render(<Controlled initial="10:00" onChange={onChange} onInvalidChange={onInvalidChange} />);

      fireEvent.change(field(), { target: { value: typed } });
      const shown = field().value;
      expect(shown).toMatch(/^\d{2}:\d{2}$/);
      expect(field()).not.toHaveAttribute("aria-invalid");

      fireEvent.blur(field());

      expect(field()).toHaveValue(shown);
      expect(field()).toHaveAttribute("aria-invalid", "true");
      expect(field()).toHaveClass("aria-invalid:border-[var(--conn-critical)]");
      expect(onChange).not.toHaveBeenCalled();
      expect(onInvalidChange).toHaveBeenLastCalledWith(true);
    },
  );

  it("drops the invalid mark as soon as the text is a time again, and passes that time on", () => {
    const onChange = vi.fn();
    const onInvalidChange = vi.fn();
    render(<Controlled initial="10:00" onChange={onChange} onInvalidChange={onInvalidChange} />);
    fireEvent.change(field(), { target: { value: "24:00" } });
    fireEvent.blur(field());

    fireEvent.change(field(), { target: { value: "23:00" } });

    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
    expect(onChange).toHaveBeenCalledWith("23:00");
  });

  it("keeps a half-typed time visible and invalid on leaving (09: stays 09:)", () => {
    const onChange = vi.fn();
    render(<Controlled initial="10:00" onChange={onChange} />);

    fireEvent.change(field(), { target: { value: "09:" } });
    fireEvent.blur(field());

    expect(field()).toHaveValue("09:");
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("passes an emptied field on as \"\" — unless it is required, where empty is invalid on leaving", () => {
    const optional = vi.fn();
    const { unmount } = render(<Controlled initial="10:00" onChange={optional} />);
    fireEvent.change(field(), { target: { value: "" } });
    fireEvent.blur(field());
    expect(optional).toHaveBeenCalledWith("");
    expect(field()).not.toHaveAttribute("aria-invalid");
    unmount();

    const required = vi.fn();
    render(<Controlled initial="10:00" required onChange={required} />);
    fireEvent.change(field(), { target: { value: "" } });
    expect(field()).toHaveValue("");
    fireEvent.blur(field());
    expect(required).not.toHaveBeenCalled();
    expect(field()).toHaveValue("");
    expect(field()).toHaveAttribute("aria-invalid", "true");
  });

  it("steps one minute with ↑/↓, ten with Shift, an hour with PageUp/PageDown — wrapping within 00:00–23:59", () => {
    const onChange = vi.fn();
    render(<Controlled initial="23:59" onChange={onChange} />);

    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(field()).toHaveValue("00:00");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(field()).toHaveValue("23:59");
    fireEvent.keyDown(field(), { key: "ArrowUp", shiftKey: true });
    expect(field()).toHaveValue("00:09");
    fireEvent.keyDown(field(), { key: "ArrowDown", shiftKey: true });
    expect(field()).toHaveValue("23:59");
    fireEvent.keyDown(field(), { key: "PageUp" });
    expect(field()).toHaveValue("00:59");
    fireEvent.keyDown(field(), { key: "PageDown" });
    fireEvent.keyDown(field(), { key: "PageDown" });
    expect(field()).toHaveValue("22:59");

    expect(onChange.mock.calls.map(([value]) => value)).toEqual([
      "00:00",
      "23:59",
      "00:09",
      "23:59",
      "00:59",
      "23:59",
      "22:59",
    ]);
  });

  it("starts the steps from 00:00 when the field holds no time", () => {
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    fireEvent.keyDown(field(), { key: "ArrowUp" });

    expect(field()).toHaveValue("00:00");
    expect(onChange).toHaveBeenCalledWith("00:00");
  });

  it("takes a new value from outside over whatever is in the field, invalid text included", () => {
    const onInvalidChange = vi.fn();
    const props = { "aria-label": "오픈", onChange: () => {}, onInvalidChange };
    const { rerender } = render(<TimeInput24 {...props} value="10:00" />);
    fireEvent.change(field(), { target: { value: "25:00" } });
    fireEvent.blur(field());
    expect(field()).toHaveAttribute("aria-invalid", "true");

    rerender(<TimeInput24 {...props} value="08:15" />);

    expect(field()).toHaveValue("08:15");
    expect(field()).not.toHaveAttribute("aria-invalid");
    expect(onInvalidChange).toHaveBeenLastCalledWith(false);
  });

  it("puts the owner's description first and its own format hint after it, and keeps the owner's aria-invalid", () => {
    render(
      <>
        <p id="owner-message">메시지</p>
        <TimeInput24 aria-label="오픈" value="09:00" onChange={() => {}} aria-describedby="owner-message" aria-invalid />
      </>,
    );

    const ids = field().getAttribute("aria-describedby")!.split(" ");
    expect(ids[0]).toBe("owner-message");
    expect(ids).toHaveLength(2);
    expect(document.getElementById(ids[1])).toHaveTextContent(koJson.TimeInput_FormatHint);
    expect(field()).toHaveAttribute("aria-invalid", "true");
  });
});
