import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Toolbar } from "./Toolbar";
import { useSerialMonitorStore } from "@/stores/serialMonitorStore";

/**
 * At ~853px the toolbar's "자동 스크롤 켬" label used to visually clip/overlap its `Switch`
 * (read like "사동 스크롤") because the label text could wrap and the group row never wrapped as
 * a whole. These assertions pin the fix: the label never breaks mid-phrase, and each group can
 * drop to its own line before any of its children get squeezed.
 */
describe("serial-monitor Toolbar — auto-scroll label spacing", () => {
  beforeEach(() => {
    useSerialMonitorStore.getState().reset();
  });

  it("keeps the auto-scroll label on one line and unshrinkable", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);

    const label = screen.getByText("자동 스크롤 켬").closest("label");
    expect(label?.className).toContain("whitespace-nowrap");
    expect(label?.className).toContain("shrink-0");
  });

  it("lets the playback group wrap instead of compressing its children", () => {
    render(<Toolbar tab="serial" exportItems={[]} selectedItems={[]} />);

    const group = screen.getByRole("group", { name: "재생 제어" });
    expect(group.className).toContain("flex-wrap");
  });
});
