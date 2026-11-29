import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StopAllButton } from "./StopAllButton";
import { HelpSheet } from "@/components/HelpSheet";
import i18n from "@/i18n";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
    stopAll.mockReset().mockResolvedValue({ succeeded: 0, failedIds: [] });
    useDeviceStore.setState({ stopAll });
  });

  afterEach(() => {
    act(() => {
      useHelpStore.getState().close();
    });
    useDeviceStore.setState({ stopAll: originalStopAll });
    mounted.splice(0).forEach((el) => el.remove());
  });

  it("plain Escape on the body opens the confirm dialog with focus on 취소", () => {
    renderButton();

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "취소" })).toHaveFocus();
    expect(stopAll).not.toHaveBeenCalled();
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
    expect(screen.queryByRole("button", { name: "정지" })).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });

  it("a non-modal role=dialog popup does not block the Escape shortcut", () => {
    renderButton();
    const popup = mount(document.createElement("div"));
    popup.setAttribute("role", "dialog");

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("button", { name: "정지" })).toBeInTheDocument();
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
    expect(screen.queryByRole("button", { name: "정지" })).not.toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(screen.getByRole("button", { name: "정지" })).toBeInTheDocument();
    expect(stopAll).not.toHaveBeenCalled();
  });
});

describe("StopAllButton — result toast", () => {
  const mockMotionCtrl = vi.mocked(deviceMotionCtrl);

  beforeEach(() => {
    mockMotionCtrl.mockReset();
    useToastStore.setState({ toasts: [] });
    useDeviceStore.setState({
      stopAll: originalStopAll,
      devices: { 1: makeDevice({ id: 1 }), 2: makeDevice({ id: 2 }), 3: makeDevice({ id: 3 }) },
      order: [1, 2, 3],
    });
  });

  afterEach(() => {
    useDeviceStore.setState({ devices: {}, order: [] });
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
});

describe("StopAllButton — count label and shortcut hint", () => {
  function setDevices(ids: number[]) {
    useDeviceStore.setState({
      devices: Object.fromEntries(ids.map((id) => [id, makeDevice({ id })])),
      order: ids,
    });
  }

  afterEach(async () => {
    useDeviceStore.setState({ devices: {}, order: [] });
    await act(async () => {
      await i18n.changeLanguage("ko");
    });
  });

  it("names the number of devices stopAll() will stop, on the button and in the confirm dialog", () => {
    setDevices([1, 2, 3]);
    renderButton();

    fireEvent.click(screen.getByRole("button", { name: "3대 장치 정지" }));

    const dialog = screen.getByRole("dialog", { name: "전체 정지 확인" });
    expect(within(dialog).getByRole("button", { name: "3대 장치 정지" })).toBeInTheDocument();
    expect(within(dialog).getByText("연결된 장치 3대의 동작을 바로 멈춰요. 계속할까요?")).toBeInTheDocument();
  });

  it("falls back to 전체 정지 with no devices", () => {
    renderButton();

    fireEvent.click(screen.getByRole("button", { name: "전체 정지" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "정지" })).toBeInTheDocument();
    expect(within(dialog).getByText("연결된 모든 장치의 동작을 바로 멈춰요. 계속할까요?")).toBeInTheDocument();
  });

  it("announces Escape via aria-keyshortcuts and shows a decorative Esc key cap", () => {
    renderButton();

    const button = screen.getByRole("button", { name: "전체 정지" });
    expect(button).toHaveAttribute("aria-keyshortcuts", "Escape");
    const kbd = button.querySelector("kbd");
    expect(kbd).toHaveTextContent("Esc");
    expect(kbd).toHaveAttribute("aria-hidden", "true");
  });

  it.each([
    [[1], "Stop 1 device"],
    [[1, 2, 3], "Stop 3 devices"],
  ])("uses the English plural for %j", async (ids, label) => {
    await act(async () => {
      await i18n.changeLanguage("en");
    });
    setDevices(ids);
    renderButton();

    expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
  });
});
