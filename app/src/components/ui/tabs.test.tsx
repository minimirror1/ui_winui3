import { useState } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Tab, TabList, TabPanel, Tabs } from "./tabs";

function Harness({ disabled }: { disabled?: string }) {
  const [value, setValue] = useState("a");
  return (
    <Tabs value={value} onValueChange={setValue} idBase="t">
      <TabList label="구역">
        {["a", "b", "c", "d"].map((key) => (
          <Tab key={key} value={key} disabled={key === disabled}>
            {key.toUpperCase()}
          </Tab>
        ))}
      </TabList>
      {["a", "b", "c", "d"].map((key) => (
        <TabPanel key={key} value={key}>
          panel {key}
        </TabPanel>
      ))}
    </Tabs>
  );
}

const tab = (name: string) => screen.getByRole("tab", { name });

function expectSelected(name: string) {
  for (const other of ["A", "B", "C", "D"]) {
    expect(tab(other)).toHaveAttribute("aria-selected", String(other === name));
    expect(tab(other)).toHaveAttribute("tabindex", other === name ? "0" : "-1");
  }
  expect(tab(name)).toHaveFocus();
  expect(screen.getByRole("tabpanel")).toHaveTextContent(`panel ${name.toLowerCase()}`);
}

describe("Tabs", () => {
  it("wires tablist label, tab ids, aria-controls and the labelled panel", () => {
    render(<Harness />);
    expect(screen.getByRole("tablist", { name: "구역" })).toBeInTheDocument();
    expect(tab("A")).toHaveAttribute("id", "t-tab-a");
    expect(tab("A")).toHaveAttribute("aria-controls", "t-panel-a");
    // Unselected panels are not rendered, so their tabs carry no dangling IDREF.
    expect(tab("B")).not.toHaveAttribute("aria-controls");

    const panel = screen.getByRole("tabpanel", { name: "A" });
    expect(panel).toHaveAttribute("id", "t-panel-a");
    expect(panel).toHaveAttribute("tabindex", "0");
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  });

  it("roving tabindex: only the selected tab is in the Tab order", () => {
    render(<Harness />);
    expect(tab("A")).toHaveAttribute("tabindex", "0");
    expect(tab("B")).toHaveAttribute("tabindex", "-1");
    expect(tab("C")).toHaveAttribute("tabindex", "-1");
  });

  it("click selects", () => {
    render(<Harness />);
    fireEvent.click(tab("C"));
    expect(tab("C")).toHaveAttribute("aria-selected", "true");
    expect(tab("C")).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("tabpanel", { name: "C" })).toHaveTextContent("panel c");
  });

  it("ArrowRight/ArrowLeft move focus and selection, wrapping at both ends", () => {
    render(<Harness />);
    tab("A").focus();
    fireEvent.keyDown(tab("A"), { key: "ArrowRight" });
    expectSelected("B");
    fireEvent.keyDown(tab("B"), { key: "ArrowLeft" });
    expectSelected("A");
    fireEvent.keyDown(tab("A"), { key: "ArrowLeft" });
    expectSelected("D");
    fireEvent.keyDown(tab("D"), { key: "ArrowRight" });
    expectSelected("A");
  });

  it("Home/End jump to the first/last tab", () => {
    render(<Harness />);
    tab("A").focus();
    fireEvent.keyDown(tab("A"), { key: "End" });
    expectSelected("D");
    fireEvent.keyDown(tab("D"), { key: "Home" });
    expectSelected("A");
  });

  it("skips disabled tabs for arrows and End", () => {
    render(<Harness disabled="b" />);
    expect(tab("B")).toBeDisabled();
    tab("A").focus();
    fireEvent.keyDown(tab("A"), { key: "ArrowRight" });
    expect(tab("C")).toHaveAttribute("aria-selected", "true");
    expect(tab("C")).toHaveFocus();
    fireEvent.keyDown(tab("C"), { key: "ArrowLeft" });
    expect(tab("A")).toHaveAttribute("aria-selected", "true");
  });

  it("skips a disabled last tab for End and wrap", () => {
    render(<Harness disabled="d" />);
    tab("A").focus();
    fireEvent.keyDown(tab("A"), { key: "End" });
    expect(tab("C")).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tab("C"), { key: "ArrowRight" });
    expect(tab("A")).toHaveAttribute("aria-selected", "true");
  });

  it("ignores other keys", () => {
    render(<Harness />);
    tab("A").focus();
    fireEvent.keyDown(tab("A"), { key: "ArrowDown" });
    expect(tab("A")).toHaveAttribute("aria-selected", "true");
  });

  it("marks the selected tab by weight and underline, not colour alone", () => {
    render(<Harness />);
    expect(tab("A").className).toContain("font-semibold");
    expect(tab("A").className).toContain("border-b-2");
    expect(tab("A").className).toContain("border-[hsl(var(--primary))]");
    expect(tab("B").className).toContain("border-transparent");
    expect(tab("B").className).not.toContain("font-semibold");
  });
});
