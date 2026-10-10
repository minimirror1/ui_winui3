import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Disclosure } from "./disclosure";

describe("Disclosure", () => {
  it("is closed by default and does not mount its children", () => {
    render(
      <Disclosure summary="고급">
        <p>숨겨진 내용</p>
      </Disclosure>,
    );

    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("숨겨진 내용")).not.toBeInTheDocument();
  });

  it("clicking the summary mounts the children and flips aria-expanded", () => {
    render(
      <Disclosure summary="고급">
        <p>숨겨진 내용</p>
      </Disclosure>,
    );

    fireEvent.click(screen.getByRole("button", { name: "고급" }));

    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("숨겨진 내용")).toBeInTheDocument();
  });

  it("clicking again unmounts the children", () => {
    render(
      <Disclosure summary="고급">
        <p>숨겨진 내용</p>
      </Disclosure>,
    );

    const button = screen.getByRole("button", { name: "고급" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("숨겨진 내용")).not.toBeInTheDocument();
  });

  it("defaultOpen renders the children already mounted", () => {
    render(
      <Disclosure summary="고급" defaultOpen>
        <p>숨겨진 내용</p>
      </Disclosure>,
    );

    expect(screen.getByRole("button", { name: "고급" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("숨겨진 내용")).toBeInTheDocument();
  });
});
