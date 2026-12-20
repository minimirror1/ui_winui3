import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { StopAllButton } from "./StopAllButton";
import { HelpSheet } from "@/components/HelpSheet";
import i18n from "@/i18n";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { connectionInitialState, useConnectionStore } from "@/stores/connectionStore";
import { useDashboardLockStore } from "@/stores/dashboardLockStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useHelpStore } from "@/stores/helpStore";
import { useToastStore } from "@/stores/toastStore";
import { deviceMotionCtrl } from "@/ipc/device";
import { makeDevice } from "@/test/fixtures";

vi.mock("@/ipc/device", () => ({
  deviceMotionCtrl: vi.fn(),
}));

const originalStopAll = useDeviceStore.getState().stopAll;
const stopAll = vi.fn();

/** jsdom has no `isContentEditable`; real browsers derive it from the `contenteditable` attribute. */
function contentEditableDiv(): HTMLElement {
  const div = document.createElement("div");
  div.setAttribute("contenteditable", "true");
  div.tabIndex = 0;
  Object.defineProperty(div, "isContentEditable", { value: true });
  return div;
}

function select(): HTMLElement {
  const el = document.createElement("select");
  el.append(new Option("a"), new Option("b"));
  return el;
}

const mounted: HTMLElement[] = [];

/** Puts `el` in the document and removes it again after the test. */
function mount(el: HTMLElement): HTMLElement {
  document.body.append(el);
  mounted.push(el);
  return el;
}

const LINKED = { connected: true, port: "COM3", baudRate: 115_200, virtualMode: false };

/** Stop-all is armed only with a serial link and at least one device on the grid. */
function arm(ids: number[] = [1]) {
  useConnectionStore.setState({ ...connectionInitialState, status: LINKED });
  useDeviceStore.setState({
    devices: Object.fromEntries(ids.map((id) => [id, makeDevice({ id })])),
    order: ids,
  });
}

function disarm() {
  act(() => {
    useConnectionStore.setState(connectionInitialState);
    useDeviceStore.setState({ devices: {}, order: [] });
  });
}

const CONFIRM = { name: "전체 정지 확인" };

function renderButton() {
  return render(
    <MemoryRouter>
      <StopAllButton />
      <HelpSheet />
    </MemoryRouter>,
  );
}

describe("StopAllButton — Escape shortcut", () => {
  beforeEach(() => {
    stopAll.mockReset().mockResolvedValue({ succeeded: 1, failedIds: [] });
    useDeviceStore.setState({ stopAll });
    arm();
  });

  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
    useDeviceStore.setState({ stopAll: originalStopAll });
    disarm();
    mounted.splice(0).forEach((el) => el.remove());
  });

  it("plain Escape on the body opens the confirm dialog with focus on 취소", () => {
    renderButton();

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("Escape and the button open the confirm dialog while the dashboard cards are locked (safety)", () => {
    useDashboardLockStore.getState().lock();
    renderButton();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /전체 정지|대 장치 정지/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /정지/ }));
    expect(stopAll).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an input", () => document.createElement("input")],
    ["a textarea", () => document.createElement("textarea")],
    ["a select", select],
    ["a contenteditable element", contentEditableDiv],
  ])("Escape while typing in %s does not open the confirm dialog", (_name, create) => {
    renderButton();
    const field = mount(create());
    field.focus();
    expect(document.activeElement).toBe(field);

    fireEvent.keyDown(field, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("Escape dispatched on the document while a field has focus does not open the confirm dialog", () => {
    renderButton();
    const input = mount(document.createElement("input"));
    input.focus();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("Escape whose target is a field does not open the confirm dialog even if focus is elsewhere", () => {
    renderButton();
    const input = mount(document.createElement("input"));
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([["ctrlKey"], ["altKey"], ["metaKey"], ["shiftKey"]])(
    "Escape with %s held does not open the confirm dialog",
    (modifier) => {
      renderButton();

      fireEvent.keyDown(document.body, { key: "Escape", [modifier]: true });

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(stopAll).not.toHaveBeenCalled();
    },
  );

  it("Escape while another modal Dialog is open does not open the confirm dialog", () => {
    const onOpenChange = vi.fn();
    render(
      <MemoryRouter>
        <StopAllButton />
        <Dialog open onOpenChange={onOpenChange}>
          <DialogHeader>
            <DialogTitle>Other</DialogTitle>
          </DialogHeader>
          <button>Inside</button>
        </Dialog>
      </MemoryRouter>,
    );

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(screen.queryByRole("dialog", CONFIRM)).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("a non-modal role=dialog popup does not block the Escape shortcut", () => {
    renderButton();
    const popup = mount(document.createElement("div"));
    popup.setAttribute("role", "dialog");

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("dialog", CONFIRM)).toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("Escape with the help sheet open only closes the sheet, and the next Escape opens the confirm", () => {
    renderButton();
    act(() => {
      useHelpStore.getState().open({ topicId: "getting-started" });
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.queryAllByRole("dialog")).toHaveLength(0);
    expect(useHelpStore.getState().topicId).toBeNull();
    expect(screen.queryByRole("dialog", CONFIRM)).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("dialog", CONFIRM)).toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });
});

describe("StopAllButton — nothing to stop", () => {
  beforeEach(() => {
    stopAll.mockReset();
    useDeviceStore.setState({ stopAll });
  });

  afterEach(() => {
    useDeviceStore.setState({ stopAll: originalStopAll });
    disarm();
  });

  it.each([
    ["no serial link (devices still on the grid)", () => useDeviceStore.setState({ devices: { 1: makeDevice({ id: 1 }) }, order: [1] })],
    ["a serial link but no device on the grid", () => useConnectionStore.setState({ status: LINKED })],
  ])("with %s the button is disabled with a reason and Escape opens nothing", (_name, setup) => {
    setup();
    renderButton();

    const button = screen.getByRole("button", { name: /정지/ });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "연결된 장치가 없습니다");

    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(button);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("losing the link closes off the shortcut and the button without a remount", () => {
    arm();
    renderButton();
    expect(screen.getByRole("button", { name: "1대 장치 정지" })).toBeEnabled();

    act(() => useConnectionStore.setState(connectionInitialState));
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("button", { name: "1대 장치 정지" })).toBeDisabled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("StopAllButton — result toast", () => {
  const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    mockMotionCtrl.mockReset();
    useToastStore.setState({ toasts: [] });
    useDeviceStore.setState({ stopAll: originalStopAll });
    arm([1, 2, 3]);
  });

  afterEach(() => {
    disarm();
  });

  it("reports devices whose re-ping got no response as not stopped, listing their ids", async () => {
    mockMotionCtrl.mockImplementation(async (id) => (id === 2 ? null : makeDevice({ id })));
    renderButton();

    fireEvent.click(screen.getByRole("button", { name: "3대 장치 정지" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "3대 장치 정지" }));
    });

    expect(mockMotionCtrl).toHaveBeenCalledTimes(3);
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([
      "2대 정지, 1대 응답 없음 (장치 02)",
    ]);
  });

  it("the failure toast's 오류 해결 보기 opens the stop-all item (T-16)", async () => {
    useHelpStore.setState({ topicId: null, anchor: null, requestId: 0 });
    mockMotionCtrl.mockImplementation(async (id) => (id === 2 ? null : makeDevice({ id })));
    renderButton();

    fireEvent.click(screen.getByRole("button", { name: "3대 장치 정지" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "3대 장치 정지" }));
    });
    const action = useToastStore.getState().toasts[0].action;
    expect(action?.label).toBe("오류 해결 보기");
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn();
    try {
      act(() => action?.onClick());

      expect(useHelpStore.getState()).toMatchObject({ topicId: "troubleshooting", anchor: "전체-정지-실패" });
      // The sheet itself opens on the item: its heading is the one scrolled to.
      const scrolled = vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];
      expect(scrolled.map((element) => element.id)).toContain("전체-정지-실패");
    } finally {
      Element.prototype.scrollIntoView = original;
      act(() => useHelpStore.getState().close());
    }
  });

  async function confirm() {
    renderButton();
    fireEvent.click(screen.getByRole("button", { name: "3대 장치 정지" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "3대 장치 정지" }));
    });
  }

  it("shows no toast when a stop-all is already running (stopAll() resolves null)", async () => {
    useDeviceStore.setState({ stopAll: vi.fn().mockResolvedValue(null) });

    await confirm();

    expect(useToastStore.getState().toasts).toEqual([]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("the real stopAll() called while one is in flight resolves null and sends nothing more", async () => {
    let release = () => {};
    mockMotionCtrl.mockImplementation(
      (id) => new Promise((resolve) => (release = () => resolve(makeDevice({ id })))),
    );
    const first = useDeviceStore.getState().stopAll();

    await expect(useDeviceStore.getState().stopAll()).resolves.toBeNull();
    expect(mockMotionCtrl).toHaveBeenCalledTimes(1);

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        release();
        await Promise.resolve();
      });
    }
    await expect(first).resolves.toEqual({ succeeded: 3, failedIds: [] });
  });

  it("never reports 0 stopped as success", async () => {
    useDeviceStore.setState({ stopAll: vi.fn().mockResolvedValue({ succeeded: 0, failedIds: [] }) });

    await confirm();

    expect(useToastStore.getState().toasts.filter((toast) => toast.variant === "success")).toEqual([]);
  });

  it("all devices silent: an error toast, not success", async () => {
    mockMotionCtrl.mockResolvedValue(null);

    await confirm();

    expect(useToastStore.getState().toasts.map(({ message, variant }) => ({ message, variant }))).toEqual([
      { message: "0대 정지, 3대 응답 없음 (장치 01, 02, 03)", variant: "error" },
    ]);
  });
});

describe("StopAllButton — count label and shortcut hint", () => {
  afterEach(async () => {
    disarm();
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("names the number of devices stopAll() will stop, on the button and in the confirm dialog", () => {
    arm([1, 2, 3]);
    renderButton();

    fireEvent.click(screen.getByRole("button", { name: "3대 장치 정지" }));

    const dialog = screen.getByRole("dialog", { name: "전체 정지 확인" });
    expect(within(dialog).getByRole("button", { name: "3대 장치 정지" })).toBeInTheDocument();
    expect(within(dialog).getByText("연결된 장치 3대의 동작을 바로 멈춥니다. 계속하시겠습니까?")).toBeInTheDocument();
  });

  it("falls back to 전체 정지 with no devices", () => {
    useConnectionStore.setState({ ...connectionInitialState, status: LINKED });
    renderButton();

    expect(screen.getByRole("button", { name: "전체 정지" })).toBeInTheDocument();
  });

  it("announces Escape via aria-keyshortcuts and shows a decorative Esc key cap", () => {
    renderButton();

    const button = screen.getByRole("button", { name: "전체 정지" });
    expect(button).toHaveAttribute("aria-keyshortcuts", "Escape");
    const kbd = button.querySelector("kbd");
    expect(kbd).toHaveTextContent("Esc");
    // Visibility lives on a wrapper: `hidden` on the Kbd itself would lose to its base `inline-flex`.
    const cap = kbd!.parentElement!;
    expect(cap).toHaveAttribute("aria-hidden", "true");
    expect(cap.className.split(" ")).toEqual(expect.arrayContaining(["hidden", "lg:inline-flex"]));
    expect(kbd!.className.split(" ")).not.toContain("hidden");
  });

  it.each([
    [[1], "Stop 1 device"],
    [[1, 2, 3], "Stop 3 devices"],
  ])("uses the English plural for %j", async (ids, label) => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    arm(ids);
    renderButton();

    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });
});

describe("StopAllButton — compact label below xl (t19-c11b)", () => {
  afterEach(async () => {
    disarm();
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("renders a compact stop square + count below xl and the full label from xl, both hidden from the accessible name", async () => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    arm([1, 2, 3, 4]);
    renderButton();

    const button = screen.getByRole("button", { name: "Stop 4 devices" });
    expect(button).toHaveAttribute("title", "Stop 4 devices");
    expect(button).toHaveAttribute("aria-keyshortcuts", "Escape");

    const compact = within(button).getByTestId("stop-all-compact");
    expect(compact).toHaveTextContent(/^4$/);
    expect(compact.querySelector("svg")).not.toBeNull();
    expect(compact).toHaveAttribute("aria-hidden", "true");
    expect(compact.className.split(/\s+/)).toContain("xl:hidden");

    const full = within(button).getByTestId("stop-all-full");
    expect(full).toHaveTextContent("Stop 4 devices");
    expect(full).toHaveAttribute("aria-hidden", "true");
    expect(full.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", "xl:inline", "whitespace-nowrap"]));
    // Never truncated: the button keeps its width instead of shrinking the label away.
    expect(button.className.split(/\s+/)).toContain("shrink-0");
  });

  it("keeps the generic name and the unavailable tooltip with nothing to stop", () => {
    renderButton();

    const button = screen.getByRole("button", { name: "전체 정지" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "연결된 장치가 없습니다");
    expect(within(button).getByTestId("stop-all-compact")).toHaveTextContent(/^$/);
  });
});
