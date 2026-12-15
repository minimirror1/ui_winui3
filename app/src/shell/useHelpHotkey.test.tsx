import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import type { ReactNode } from "react";
import { useHelpHotkey } from "./useHelpHotkey";
import { useHelpStore } from "@/stores/helpStore";
import { getTopicForScreen } from "@/manual";
import { Dialog } from "@/components/ui/dialog";
import { HelpSheet } from "@/components/HelpSheet";

function LocationProbe() {
  const location = useLocation();
  return (
    <span data-testid="location">
      {location.pathname}
      {location.search}
    </span>
  );
}

function Harness() {
  useHelpHotkey();
  return null;
}

function renderAt(path: string, extra?: ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <Harness />
      {extra}
    </MemoryRouter>,
  );
}

describe("useHelpHotkey", () => {
  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
  });

  it("F1 on /setup/server opens the help sheet for the setup/server topic", () => {
    renderAt("/setup/server");

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "setup/server")?.id);
  });

  it("F1 on /devices/3?tab=power opens the help sheet for the device/power topic", () => {
    renderAt("/devices/3?tab=power");

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "device/power")?.id);
  });

  it.each([
    ["motion-files", "모션-파일"],
    ["files", "장치-파일-고급"],
  ])("F1 on /devices/3?tab=%s opens the device-files topic at #%s, like the tab's ? button", (tab, anchor) => {
    renderAt(`/devices/3?tab=${tab}`);

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBe(getTopicForScreen("ko", "device/files")?.id);
    expect(useHelpStore.getState().anchor).toBe(anchor);
  });

  it("F1 on /manual does nothing harmful — no topic opens and it stays on /manual", () => {
    renderAt("/manual");

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual");
  });

  it("F1 on an unmapped screen navigates to /manual", () => {
    renderAt("/manual-index");

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.getByTestId("location")).toHaveTextContent("/manual");
  });

  it("does nothing while another dialog is already open", () => {
    renderAt(
      "/setup/server",
      <Dialog open onOpenChange={() => {}}>
        <p>other dialog</p>
      </Dialog>,
    );

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBeNull();
  });

  it("F1 while the help sheet is already open is a no-op", () => {
    renderAt("/setup/connection", <HelpSheet />);
    act(() => {
      useHelpStore.getState().open({ screenKey: "setup/server" });
    });
    const openTopicId = useHelpStore.getState().topicId;

    fireEvent.keyDown(document, { key: "F1" });

    expect(useHelpStore.getState().topicId).toBe(openTopicId);
  });

  it("ignores modified F1 (e.g. Shift+F1)", () => {
    renderAt("/setup/server");

    fireEvent.keyDown(document, { key: "F1", shiftKey: true });

    expect(useHelpStore.getState().topicId).toBeNull();
  });

  it("does not touch Escape or Space handling", () => {
    renderAt("/dashboard");

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: " " });

    expect(useHelpStore.getState().topicId).toBeNull();
  });
});
