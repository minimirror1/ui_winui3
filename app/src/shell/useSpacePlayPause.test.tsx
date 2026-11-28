import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useSpacePlayPause } from "./useSpacePlayPause";
import { useDeviceStore } from "@/stores/deviceStore";
import { deviceMotionCtrl } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";
import { DeviceCard } from "@/routes/dashboard/DeviceCard";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));

const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

function device(overrides: Partial<DeviceDto>): DeviceDto {
  return makeDevice({
    id: 2,
    name: "Device 2",
    statusMessage: "Ready",
    cardStatus: "Ready",
    powerStatus: "ON",
    ...overrides,
  });
}

/** Stands in for the dashboard: one text field plus one focusable `DeviceCard` root. */
function Harness() {
  useSpacePlayPause();
  return (
    <>
      <input aria-label="note" />
      <div data-device-card="2" data-testid="card" tabIndex={-1} />
    </>
  );
}

/** Flushes the `playMotion` promise the keydown handler fires and forgets. */
async function flushIpc() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe("useSpacePlayPause", () => {
  beforeEach(() => {
    mockMotionCtrl.mockReset().mockResolvedValue(null);
    useDeviceStore.setState({ devices: { 2: device({}) }, order: [2] });
  });

  it("ignores Space while focus is in an input, so typing a space does not play a motion", async () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Harness />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText("note");
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("plays the focused card's motion on Space when focus is not in a form control", async () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Harness />
      </MemoryRouter>,
    );

    const card = screen.getByTestId("card");
    card.focus();
    expect(document.activeElement).toBe(card);

    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Play");
  });

  it("pauses the focused card's motion on Space when it is already playing", async () => {
    useDeviceStore.setState({ devices: { 2: device({ motionState: "Playing" }) } });
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Harness />
      </MemoryRouter>,
    );

    const card = screen.getByTestId("card");
    card.focus();
    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Pause");
  });

  it("leaves Space to a focused real DeviceCard 「정지」 button: no Play is sent and the native click is not blocked", async () => {
    function DashboardHarness() {
      useSpacePlayPause();
      return <DeviceCard device={useDeviceStore.getState().devices[2]} />;
    }
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <DashboardHarness />
      </MemoryRouter>,
    );

    const stop = screen.getByRole("button", { name: "정지" });
    stop.focus();
    expect(document.activeElement).toBe(stop);

    const notPrevented = fireEvent.keyDown(stop, { key: " " });
    await flushIpc();

    expect(notPrevented).toBe(true);
    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("ignores Space on focused ARIA widgets inside a card (role=switch/checkbox/option/combobox)", async () => {
    function WidgetHarness() {
      useSpacePlayPause();
      return (
        <div data-device-card="2">
          {["switch", "checkbox", "option", "combobox"].map((role) => (
            <div key={role} role={role} aria-label={role} tabIndex={0} />
          ))}
        </div>
      );
    }
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <WidgetHarness />
      </MemoryRouter>,
    );

    for (const role of ["switch", "checkbox", "option", "combobox"]) {
      const widget = screen.getByLabelText(role);
      widget.focus();
      fireEvent.keyDown(widget, { key: " " });
    }
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });
});
