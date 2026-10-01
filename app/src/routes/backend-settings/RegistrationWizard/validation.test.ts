import { describe, expect, it } from "vitest";
import { createInitialFormState, type RegistrationFormState } from "./types";
import { canGoNext } from "./validation";

function withState(overrides: Partial<RegistrationFormState>): RegistrationFormState {
  return { ...createInitialFormState(), ...overrides };
}

describe("canGoNext — step 1 (Store)", () => {
  it("requires a selection in select mode", () => {
    expect(canGoNext(withState({ step: 1, mode: "select", selectedStoreId: "" }))).toBe(false);
    expect(canGoNext(withState({ step: 1, mode: "select", selectedStoreId: "store-1" }))).toBe(true);
  });

  it("requires every new-store field, including a valid invariant lat/lng, in new mode", () => {
    const complete = withState({
      step: 1,
      mode: "new",
      newStoreName: "Gentle Store",
      newStoreCountryCode: "KR",
      newStoreAddress: "Seoul",
      newStoreLatitude: "37.5665",
      newStoreLongitude: "126.9780",
      newStoreTimezone: "Asia/Seoul",
    });
    expect(canGoNext(complete)).toBe(true);

    expect(canGoNext({ ...complete, newStoreName: "" })).toBe(false);
    expect(canGoNext({ ...complete, newStoreLatitude: "37,5665" })).toBe(false);
    expect(canGoNext({ ...complete, newStoreLongitude: "" })).toBe(false);
  });
});

describe("canGoNext — step 2 (PC)", () => {
  it("requires a selection in select mode, or name+swVersion in new mode", () => {
    expect(canGoNext(withState({ step: 2, mode: "select", selectedPcId: "" }))).toBe(false);
    expect(canGoNext(withState({ step: 2, mode: "select", selectedPcId: "pc-1" }))).toBe(true);
    expect(
      canGoNext(withState({ step: 2, mode: "new", newPcName: "PC-1", newPcSwVersion: "" })),
    ).toBe(false);
    expect(
      canGoNext(withState({ step: 2, mode: "new", newPcName: "PC-1", newPcSwVersion: "1.0.0" })),
    ).toBe(true);
  });
});

describe("canGoNext — step 3 (Object)", () => {
  it("requires a selection in select mode", () => {
    expect(canGoNext(withState({ step: 3, mode: "select", selectedObjectId: "" }))).toBe(false);
    expect(canGoNext(withState({ step: 3, mode: "select", selectedObjectId: "obj-1" }))).toBe(true);
  });

  it("requires every new-object field in new mode", () => {
    const complete = withState({
      step: 3,
      mode: "new",
      newObjectName: "Arm",
      newObjectStartTime: "09:00",
      newObjectEndTime: "18:00",
      newObjectBoardId: "1-0",
      newObjectBoardType: "Servo",
      newObjectFirmwareVersion: "1.0.0",
    });
    expect(canGoNext(complete)).toBe(true);
    expect(canGoNext({ ...complete, newObjectBoardId: "" })).toBe(false);
  });
});
