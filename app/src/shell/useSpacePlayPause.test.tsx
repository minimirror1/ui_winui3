import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { announce } from "./announcer";
import { useSpacePlayPause } from "./useSpacePlayPause";
import { ConnectionPanel } from "./ConnectionPanel";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { deviceMotionCtrl } from "@/ipc/device";
import { listSerialPorts, serialStatus } from "@/ipc/serial";
import type { DeviceDto } from "@/ipc/DeviceDto";
import { makeDevice } from "@/test/fixtures";
import { DeviceCard } from "@/routes/dashboard/DeviceCard";
import { Dialog, DialogTitle } from "@/components/ui/dialog";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
  deviceScan: vi.fn(),
}));

vi.mock("./announcer", () => ({ announce: vi.fn() }));

vi.mock("@/ipc/serial", () => ({
  listSerialPorts: vi.fn(),
  serialConnect: vi.fn(),
  serialDisconnect: vi.fn(),
  serialStatus: vi.fn(),
}));

vi.mock("@/ipc/settings", () => ({
  setVirtualMode: vi.fn(),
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

/** Stands in for the dashboard: one text field plus the real `DeviceCard` for device 2. */
function Harness({ children }: { children?: React.ReactNode }) {
  useSpacePlayPause();
  const device2 = useDeviceStore((state) => state.devices[2]);
  return (
    <>
      <input aria-label="note" />
      <DeviceCard device={device2} />
      {children}
    </>
  );
}

function renderAt(path: string, children?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Harness>{children}</Harness>
    </MemoryRouter>,
  );
}

/** Tab-equivalent: focus the real card root (`role="group"`, `tabIndex=0`). */
function focusCard() {
  const card = screen.getByRole("group", { name: /\(02번\)/ });
  card.focus();
  expect(document.activeElement).toBe(card);
  return card;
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
    useDeviceStore.setState({ devices: { 2: device({}) }, order: [2], lastSeenAt: {}, motionPending: {} });
    useDashboardLockStore.getState().unlock();
  });

  it("while the cards are locked, Space sends nothing, still blocks scrolling, and points at the unlock toggle", async () => {
    useDashboardLockStore.getState().lock();
    useDashboardLockStore.setState({ attentionSeq: 0 });
    vi.mocked(announce).mockClear();
    renderAt("/dashboard");

    const card = focusCard();
    expect(fireEvent.keyDown(card, { key: " " })).toBe(false);
    expect(fireEvent.keyDown(card, { key: " ", repeat: true })).toBe(false);
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
    expect(useDashboardLockStore.getState().attentionSeq).toBe(1);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("잠겨 있습니다. 제목 줄의 잠금 해제를 누른 뒤 사용할 수 있습니다.");
  });

  it("a Space command refills the unlock window", async () => {
    useDashboardLockStore.setState({ unlockDeadlineMs: Date.now() + 5_000, secondsRemaining: 5 });
    renderAt("/dashboard");

    fireEvent.keyDown(focusCard(), { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Play");
    expect(useDashboardLockStore.getState().secondsRemaining).toBe(60);
  });

  it("ignores Space while focus is in an input, so typing a space does not play a motion", async () => {
    renderAt("/dashboard");

    const input = screen.getByLabelText("note");
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.keyDown(input, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("Space on a focused real DeviceCard root plays a stopped device and keeps the page from scrolling", async () => {
    renderAt("/dashboard");

    const card = focusCard();
    const notPrevented = fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(notPrevented).toBe(false);
    expect(mockMotionCtrl).toHaveBeenCalledTimes(1);
    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Play");
  });

  it("a held Space (key auto-repeat) sends nothing more but still blocks scrolling", async () => {
    renderAt("/dashboard");

    const card = focusCard();
    const notPrevented = fireEvent.keyDown(card, { key: " ", repeat: true });
    await flushIpc();

    expect(notPrevented).toBe(false);
    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it.each([["ctrlKey"], ["altKey"], ["metaKey"], ["shiftKey"]])(
    "Space with %s held does nothing and leaves the key alone",
    async (modifier) => {
      renderAt("/dashboard");

      const card = focusCard();
      expect(fireEvent.keyDown(card, { key: " ", [modifier]: true })).toBe(true);
      await flushIpc();

      expect(mockMotionCtrl).not.toHaveBeenCalled();
    },
  );

  it("ignores a Space keydown someone already handled (defaultPrevented)", async () => {
    renderAt("/dashboard");
    const card = focusCard();
    const claim = (event: KeyboardEvent) => event.preventDefault();
    card.addEventListener("keydown", claim);

    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    card.removeEventListener("keydown", claim);
    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("a second Space while the first command is in flight sends nothing, and the card buttons show busy", async () => {
    let answer: (dto: DeviceDto | null) => void = () => {};
    mockMotionCtrl.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    renderAt("/dashboard");

    const card = focusCard();
    fireEvent.keyDown(card, { key: " " });
    await flushIpc();
    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "정지" })).toBeDisabled();

    await act(async () => {
      answer(null);
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "정지" })).toBeEnabled();
  });

  it("Space while the card's own Play click is still in flight sends nothing more", async () => {
    mockMotionCtrl.mockImplementation(() => new Promise(() => {}));
    renderAt("/dashboard");

    fireEvent.click(screen.getByRole("button", { name: "재생" }));
    await flushIpc();
    const card = focusCard();
    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(mockMotionCtrl).toHaveBeenCalledTimes(1);
  });

  it("sends nothing to a device that stopped answering, but still keeps the page from scrolling", async () => {
    useDeviceStore.setState({ devices: { 2: device({ isConnected: false }) } });
    renderAt("/dashboard");

    const card = focusCard();
    expect(fireEvent.keyDown(card, { key: " " })).toBe(false);
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("does nothing outside /dashboard", async () => {
    renderAt("/devices/2");

    const card = focusCard();
    expect(fireEvent.keyDown(card, { key: " " })).toBe(true);
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("still works with the non-modal connection popover open", async () => {
    useConnectionStore.setState(connectionInitialState);
    vi.mocked(listSerialPorts).mockResolvedValue(["COM3"]);
    vi.mocked(serialStatus).mockResolvedValue({ connected: false, port: null, baudRate: null, virtualMode: false });
    renderAt("/dashboard", <ConnectionPanel />);
    await flushIpc();
    fireEvent.click(screen.getByRole("button", { name: "연결 끊김" }));
    await flushIpc();
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-modal");

    const card = focusCard();
    fireEvent.keyDown(card, { key: " " });
    await flushIpc();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mockMotionCtrl).toHaveBeenCalledWith(2, "Play");
  });

  it("does nothing while a modal Dialog is open", async () => {
    renderAt(
      "/dashboard",
      <Dialog open onOpenChange={() => {}}>
        <DialogTitle>modal</DialogTitle>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");

    const card = screen.getByRole("group", { name: /\(02번\)/, hidden: true });
    card.focus();
    expect(fireEvent.keyDown(card, { key: " " })).toBe(true);
    await flushIpc();

    expect(mockMotionCtrl).not.toHaveBeenCalled();
  });

  it("pauses the focused real card's motion on Space when it is already playing", async () => {
    useDeviceStore.setState({ devices: { 2: device({ motionState: "Playing" }) } });
    renderAt("/dashboard");

    const card = focusCard();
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
