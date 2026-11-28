import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dialog } from "@/components/ui/dialog";
import { CountryCodeInput } from "./CountryCodeInput";

const INVALID_TEXT = "ISO 3166-1 국가 코드가 아닙니다. 목록에서 선택하세요.";
const THAILAND_KO = new Intl.DisplayNames(["ko"], { type: "region" }).of("TH")!;

function Harness({
  initial = "",
  onChange,
  onCommit,
  allowEmpty,
}: {
  initial?: string;
  onChange?: (value: string) => void;
  onCommit?: (code: string) => void;
  allowEmpty?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <CountryCodeInput
      aria-label="국가 코드"
      value={value}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      onCommit={onCommit}
      allowEmpty={allowEmpty}
    />
  );
}

function type(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: text } });
}

describe("CountryCodeInput", () => {
  it("upper-cases what is typed", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "kr");

    expect(input).toHaveValue("KR");
    expect(onChange).toHaveBeenLastCalledWith("KR");
  });

  it("is a combobox with a placeholder, closed until the user types", () => {
    render(<Harness />);
    const input = screen.getByRole("combobox", { name: "국가 코드" });

    expect(input).toHaveAttribute("placeholder", "코드 또는 국가 이름");
    expect(input).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("suggests countries by name, each labelled with the Korean name, the English name and the code", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "thai");

    expect(input).toHaveAttribute("aria-expanded", "true");
    expect(input).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
    expect(screen.getByRole("option", { name: `${THAILAND_KO} / Thailand / TH` })).toBeInTheDocument();
  });

  it("suggests by code too, the exact code first", () => {
    render(<Harness />);

    type(screen.getByLabelText("국가 코드"), "us");

    expect(screen.getAllByRole("option")[0]).toHaveTextContent(/ \/ US$/);
  });

  it("finds Korea by 한국 / 대한 and shows both names", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "한국");
    expect(screen.getAllByRole("option")[0]).toHaveAccessibleName("대한민국 / South Korea / KR");

    type(input, "대한");
    expect(screen.getAllByRole("option")[0]).toHaveAccessibleName("대한민국 / South Korea / KR");
  });

  it("picks a country typed in English with the keyboard alone", () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "japan");
    expect(input).toHaveValue("JAPAN");
    expect(screen.getAllByRole("option")[0]).toHaveAccessibleName("일본 / Japan / JP");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledWith("JP");
    expect(input).toHaveValue("JP");
  });

  it.each(["ZZ", "XX", "K1"])("shows the inline error for %s once the box is left, and never commits it", (code) => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");

    fireEvent.focus(input);
    type(input, code);
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);

    expect(screen.getByRole("alert")).toHaveTextContent(INVALID_TEXT);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", screen.getByRole("alert").id);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows the error right away, while focused, when nothing matches the text", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    fireEvent.focus(input);
    type(input, "K1");

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(INVALID_TEXT);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("shows no error for blank, and none for a valid code", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    type(input, "KR");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "false");
    type(input, "");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["thai", "japan", "싱가"])(
    "holds the error back while %s is being searched with suggestions showing, and shows it after blur without a pick",
    (text) => {
      const onCommit = vi.fn();
      render(<Harness onCommit={onCommit} />);
      const input = screen.getByLabelText("국가 코드");

      fireEvent.focus(input);
      type(input, text);

      expect(screen.getAllByRole("option").length).toBeGreaterThan(0);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(input).toHaveAttribute("aria-invalid", "false");
      expect(input).not.toHaveAttribute("aria-describedby");

      fireEvent.blur(input);

      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent(INVALID_TEXT);
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(onCommit).not.toHaveBeenCalled();
    },
  );

  it("shows the error when the list is closed with Escape without a pick", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "thai");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.getByRole("alert")).toHaveTextContent(INVALID_TEXT);
  });

  it("holds the error back while an IME composition is in progress", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");

    fireEvent.compositionStart(input);
    type(input, "K1");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    fireEvent.compositionEnd(input);

    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("commits a valid code left in the box, once, in canonical case", () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "kr");
    fireEvent.blur(input);
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("KR");
  });

  it("commits a valid code on Enter", () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");

    type(input, "US");
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledWith("US");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("commits nothing when the user tabs through without editing", () => {
    const onCommit = vi.fn();
    render(<Harness initial="KR" onCommit={onCommit} allowEmpty />);
    const input = screen.getByLabelText("국가 코드");

    fireEvent.focus(input);
    fireEvent.blur(input);

    expect(onCommit).not.toHaveBeenCalled();
  });

  it("fills the box and commits when a suggestion is clicked", () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");
    type(input, "thai");

    fireEvent.click(screen.getByRole("option", { name: `${THAILAND_KO} / Thailand / TH` }));

    expect(input).toHaveValue("TH");
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith("TH");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks the arrow-key highlight with an outline, not only the faint --muted fill", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");
    type(input, "u");
    const options = screen.getAllByRole("option");
    expect(options[0].className).not.toContain("outline-2");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[0].className).toContain("outline-2");
    expect(options[0].className).toContain("outline-[hsl(var(--primary))]");
    expect(options[1].className).not.toContain("outline-2");
  });

  it("walks the suggestions with the arrow keys and picks the highlighted one with Enter", () => {
    const onCommit = vi.fn();
    render(<Harness onCommit={onCommit} />);
    const input = screen.getByLabelText("국가 코드");
    type(input, "u");
    const options = screen.getAllByRole("option");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[0].id);
    expect(options[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input).toHaveAttribute("aria-activedescendant", options[1].id);

    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(input).toHaveAttribute("aria-activedescendant", options[options.length - 1].id);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onCommit).toHaveBeenCalledTimes(1);
    // "u": US (code + name prefix, a legacy popular country) leads.
    expect(onCommit).toHaveBeenCalledWith("US");
    expect(input).toHaveValue("US");
  });

  it("closes the list on Escape", () => {
    render(<Harness />);
    const input = screen.getByLabelText("국가 코드");
    type(input, "u");

    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("closes only the list, not the surrounding dialog, on the first Escape", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <Harness />
      </Dialog>,
    );
    const input = screen.getByLabelText("국가 코드");
    type(input, "u");

    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("commits blank as an empty selection only when allowEmpty is set", () => {
    const withEmpty = vi.fn();
    const without = vi.fn();
    const { unmount } = render(<Harness initial="KR" onCommit={withEmpty} allowEmpty />);
    let input = screen.getByLabelText("국가 코드");
    type(input, "");
    fireEvent.blur(input);
    expect(withEmpty).toHaveBeenCalledWith("");
    unmount();

    render(<Harness initial="KR" onCommit={without} />);
    input = screen.getByLabelText("국가 코드");
    type(input, "");
    fireEvent.blur(input);
    expect(without).not.toHaveBeenCalled();
  });

  it("lines the list up with the box's right edge by default, its left edge with listAlign=start", () => {
    const { unmount } = render(<CountryCodeInput aria-label="국가 코드" value="u" onChange={() => {}} />);
    fireEvent.click(screen.getByLabelText("국가 코드"));
    expect(screen.getByRole("listbox")).toHaveClass("right-0");
    unmount();

    render(<CountryCodeInput aria-label="국가 코드" value="u" onChange={() => {}} listAlign="start" />);
    fireEvent.click(screen.getByLabelText("국가 코드"));
    expect(screen.getByRole("listbox")).toHaveClass("left-0");
  });

  it("forwards id so a <label htmlFor> reaches the input", () => {
    render(
      <>
        <label htmlFor="country">국가</label>
        <CountryCodeInput id="country" value="" onChange={() => {}} />
      </>,
    );

    expect(screen.getByLabelText("국가")).toHaveAttribute("role", "combobox");
  });
});
