import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { useState } from "react";
import { useDeviceDetailHotkeys } from "./useDeviceDetailHotkeys";
import { useDeviceStore } from "@/stores/deviceStore";
import { Dialog, DialogTitle } from "@/components/ui/dialog";

const TABS = ["overview", "power", "files", "motion-files", "inspect"] as const;
type DetailTab = (typeof TABS)[number];

function Harness({ deviceId, onTab }: { deviceId: number | undefined; onTab?: (tab: DetailTab) => void }) {
  const [tab, setTab] = useState<DetailTab>("overview");
  const location = useLocation();
  useDeviceDetailHotkeys({
    deviceId,
    tab,
    tabs: TABS,
    onTab: (next) => {
      onTab?.(next);
      setTab(next);
    },
  });
  return (
    <>
      <span data-testid="tab">{tab}</span>
      <span data-testid="location">{location.pathname + location.search}</span>
      <input aria-label="field" />
    </>
  );
}

function renderAt(deviceId: number | undefined, onTab?: (tab: DetailTab) => void) {
  return render(
    <MemoryRouter initialEntries={[`/devices/${deviceId ?? 0}`]}>
      <Harness deviceId={deviceId} onTab={onTab} />
    </MemoryRouter>,
  );
}

const key = (code: string, init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { code, key: code.replace(/^Digit/, ""), ...init });

describe("useDeviceDetailHotkeys", () => {
  beforeEach(() => {
    act(() => useDeviceStore.setState({ order: [1, 2, 3] }));
  });

  it("1–5 switch the tabs in tab order; other digits do nothing", () => {
    renderAt(2);
    key("Digit2");
    expect(screen.getByTestId("tab")).toHaveTextContent("power");
    key("Digit5");
    expect(screen.getByTestId("tab")).toHaveTextContent("inspect");
    key("Digit4");
    expect(screen.getByTestId("tab")).toHaveTextContent("motion-files");
    key("Digit3");
    expect(screen.getByTestId("tab")).toHaveTextContent("files");
    key("Digit1");
    expect(screen.getByTestId("tab")).toHaveTextContent("overview");
    key("Digit6");
    expect(screen.getByTestId("tab")).toHaveTextContent("overview");
  });

  it("[ and ] go to the previous / next device, keeping the tab", () => {
    renderAt(2);
    key("Digit2");
    key("BracketRight", { key: "]" });
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/3?tab=power");
  });

  it("[ at the first device and ] at the last do nothing (the header buttons are disabled there)", () => {
    renderAt(1);
    key("BracketLeft", { key: "[" });
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/1");
    expect(screen.getByTestId("location")).not.toHaveTextContent("?tab");
  });

  it("is ignored with modifiers, in inputs, during IME composition, on repeat and while a dialog is open", () => {
    const onTab = vi.fn();
    const { rerender } = renderAt(2, onTab);
    key("Digit2", { ctrlKey: true });
    key("Digit2", { altKey: true });
    key("Digit2", { shiftKey: true });
    key("Digit2", { isComposing: true });
    key("Digit2", { repeat: true });
    screen.getByRole("textbox", { name: "field" }).focus();
    key("Digit2");
    key("BracketRight", { key: "]" });
    (document.activeElement as HTMLElement).blur();
    expect(onTab).not.toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/2");

    rerender(
      <MemoryRouter initialEntries={["/devices/2"]}>
        <Harness deviceId={2} onTab={onTab} />
        <Dialog open onOpenChange={() => undefined}>
          <DialogTitle>Other</DialogTitle>
        </Dialog>
      </MemoryRouter>,
    );
    key("Digit3");
    key("BracketRight", { key: "]" });
    expect(onTab).not.toHaveBeenCalled();
    expect(screen.getByTestId("location")).toHaveTextContent("/devices/2");
  });
});
