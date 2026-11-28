import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Field } from "./Field";

describe("settings Field", () => {
  it("associates the label with a single-element control via htmlFor, activating it on label click", () => {
    const onClick = vi.fn();
    render(
      <Field label="Example">
        <button type="button" onClick={onClick}>
          Control
        </button>
      </Field>,
    );

    fireEvent.click(screen.getByText("Example"));

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders the description under the label", () => {
    render(
      <Field label="Example" description="Helper text">
        <button type="button">Control</button>
      </Field>,
    );

    expect(screen.getByText("Helper text")).toBeInTheDocument();
  });

  it("keeps Korean words whole when the label and description wrap", () => {
    render(
      <Field label="국가 코드" description="코드나 이름을 입력해 목록에서 고르세요">
        <button type="button">Control</button>
      </Field>,
    );

    // `break-keep` (word-break: keep-all) on the text column, so both wrap only at spaces.
    expect(screen.getByText("코드나 이름을 입력해 목록에서 고르세요").closest(".break-keep")).not.toBeNull();
    expect(screen.getByText("국가 코드").closest(".break-keep")).not.toBeNull();
    expect(screen.getByText("Control").closest(".break-keep")).toBeNull();
  });

  it("leaves multi-element children untouched and does not point the label at them", () => {
    render(
      <Field label="Example" htmlFor="inner-input">
        <div>
          <input id="inner-input" aria-label="Inner" />
          <input aria-label="Other" />
        </div>
      </Field>,
    );

    const label = screen.getByText("Example");
    expect(label).toHaveAttribute("for", "inner-input");
    expect(screen.getByLabelText("Inner")).toHaveAttribute("id", "inner-input");
  });
});
