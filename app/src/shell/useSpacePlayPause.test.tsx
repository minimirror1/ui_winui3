import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useSpacePlayPause } from "./useSpacePlayPause";
import { useDeviceStore } from "@/stores/deviceStore";
import { deviceMotionCtrl } from "@/ipc/device";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";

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
});
