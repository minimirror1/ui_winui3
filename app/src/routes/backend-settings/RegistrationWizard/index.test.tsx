import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  backendCreateObject,
  backendCreatePc,
  backendCreateStore,
  backendGetStoreDetail,
  backendGetStoreList,
} from "@/ipc/backend";
import { backendSettingsInitialState, useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { RegistrationWizard } from "./index";

vi.mock("@/ipc/backend", () => ({
  backendCreateStore: vi.fn(),
  backendUpdateStore: vi.fn(),
  backendCreatePc: vi.fn(),
  backendUpdatePc: vi.fn(),
  backendCreateObject: vi.fn(),
  backendUpdateObject: vi.fn(),
  backendGetStoreDetail: vi.fn(),
  backendGetStoreList: vi.fn(),
}));

const createStore = vi.mocked(backendCreateStore);
const createPc = vi.mocked(backendCreatePc);
const createObject = vi.mocked(backendCreateObject);
const getStoreList = vi.mocked(backendGetStoreList);
const getStoreDetail = vi.mocked(backendGetStoreDetail);

async function fillStoreStepAsNew() {
  fireEvent.click(screen.getByRole("button", { name: "신규 등록" }));
  fireEvent.change(screen.getByLabelText("Store Name"), { target: { value: "Gentle Store" } });
  fireEvent.change(screen.getByLabelText("Country Code"), { target: { value: "KR" } });
  fireEvent.change(screen.getByLabelText("Address"), { target: { value: "Seoul" } });
  fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "37.5665" } });
  fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "126.9780" } });
  fireEvent.change(screen.getByLabelText("Timezone"), { target: { value: "Asia/Seoul" } });
}

async function fillPcStepAsNew() {
  fireEvent.click(screen.getByRole("button", { name: "신규 등록" }));
  fireEvent.change(screen.getByLabelText("PC Name"), { target: { value: "PC-1" } });
  fireEvent.change(screen.getByLabelText("Software Version"), { target: { value: "1.0.0" } });
}

async function fillObjectStepAsNew() {
  fireEvent.click(screen.getByRole("button", { name: "신규 등록" }));
  fireEvent.change(screen.getByLabelText("Object Name"), { target: { value: "Arm" } });
  fireEvent.change(screen.getByLabelText("Start Time"), { target: { value: "09:00" } });
  fireEvent.change(screen.getByLabelText("End Time"), { target: { value: "18:00" } });
  fireEvent.change(screen.getByLabelText("Board ID"), { target: { value: "1-0" } });
  fireEvent.change(screen.getByLabelText("Board Type"), { target: { value: "Servo" } });
  fireEvent.change(screen.getByLabelText("Firmware Version"), { target: { value: "1.0.0" } });
}

describe("RegistrationWizard", () => {
  beforeEach(() => {
    createStore.mockReset();
    createPc.mockReset();
    createObject.mockReset();
    getStoreList.mockReset();
    getStoreDetail.mockReset();
    useBackendSettingsStore.setState(backendSettingsInitialState);
  });

  it("starts on step 1 and moves to step 2 after a valid Next", async () => {
    createStore.mockResolvedValue({ id: "store-1", storeName: "Gentle Store" });

    render(<RegistrationWizard open onOpenChange={() => {}} />);
    expect(screen.getByText("단계 1/3 — Store")).toBeInTheDocument();

    await fillStoreStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("단계 2/3 — PC")).toBeInTheDocument();
  });

  it("Back returns to the previous step without re-running its side effects", async () => {
    createStore.mockResolvedValue({ id: "store-1", storeName: "Gentle Store" });

    render(<RegistrationWizard open onOpenChange={() => {}} />);
    await fillStoreStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      await Promise.resolve();
    });
    expect(screen.getByText("단계 2/3 — PC")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "뒤로" }));
    expect(screen.getByText("단계 1/3 — Store")).toBeInTheDocument();
    expect(createStore).toHaveBeenCalledTimes(1);
  });

  it("surfaces a network error on the current step and does not advance", async () => {
    createStore.mockRejectedValue(new Error("network unreachable"));

    render(<RegistrationWizard open onOpenChange={() => {}} />);
    await fillStoreStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    const statusText = screen.getByText("network unreachable");
    expect(statusText).toBeInTheDocument();
    expect(statusText.className).toContain("text-[var(--conn-critical)]");
    expect(statusText.className).not.toContain("text-red-500");
    expect(screen.getByText("단계 1/3 — Store")).toBeInTheDocument();
  });

  it("runs the full create/create/create happy path and applies the result on finish", async () => {
    createStore.mockResolvedValue({ id: "store-1", storeName: "Gentle Store" });
    createPc.mockResolvedValue({ storeId: "store-1", pcId: "pc-1" });
    createObject.mockResolvedValue({ objectId: "obj-1" });
    getStoreList.mockResolvedValue([{ storeId: "store-1", storeName: "Gentle Store", countryCode: "KR" }]);
    getStoreDetail.mockResolvedValue({
      storeId: "store-1",
      storeName: "Gentle Store",
      countryCode: "KR",
      pcs: [],
      address: null,
      latitude: null,
      longitude: null,
      timezone: null,
    });

    const onOpenChange = vi.fn();
    render(<RegistrationWizard open onOpenChange={onOpenChange} />);

    await fillStoreStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await fillPcStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "다음" }));
      await Promise.resolve();
      await Promise.resolve();
    });

    await fillObjectStepAsNew();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "완료" }));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(createStore).toHaveBeenCalledWith(
      expect.objectContaining({ storeName: "Gentle Store", countryCode: "KR" }),
    );
    expect(createPc).toHaveBeenCalledWith("store-1", expect.objectContaining({ pcName: "PC-1" }));
    expect(createObject).toHaveBeenCalledWith(
      "store-1",
      "pc-1",
      expect.objectContaining({ objectName: "Arm" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(useBackendSettingsStore.getState().selectedStoreId).toBe("store-1");
  });
});
