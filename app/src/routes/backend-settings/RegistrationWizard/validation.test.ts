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

describe("canGoNext — step 1 country code (ISO 3166-1 allowlist)", () => {
  const newStore = withState({
    step: 1,
    mode: "new",
    newStoreName: "Gentle Store",
    newStoreCountryCode: "KR",
    newStoreAddress: "Seoul",
    newStoreLatitude: "37.5665",
    newStoreLongitude: "126.9780",
    newStoreTimezone: "Asia/Seoul",
  });

  it("accepts a new store whose code is on the list, in either case", () => {
    for (const code of ["KR", "US", "TH", "kr", " th "]) {
      expect(canGoNext({ ...newStore, newStoreCountryCode: code })).toBe(true);
    }
  });

  it("blocks a new store whose code is not on the list, or is blank", () => {
    for (const code of ["ZZ", "XX", "K1", "KOR", "UK", ""]) {
      expect(canGoNext({ ...newStore, newStoreCountryCode: code })).toBe(false);
    }
  });

  describe("editing an existing store", () => {
    const original = {
      name: "Gentle Store",
      countryCode: "KR",
      address: "Seoul",
      latitude: "37.5665",
      longitude: "126.978",
      timezone: "Asia/Seoul",
    };
    // The edit form is open, populated from the server, and the user changed the address.
    const editing = withState({
      step: 1,
      mode: "select",
      selectedStoreId: "store-1",
      editExpanded: true,
      editStoreName: original.name,
      editStoreCountryCode: original.countryCode,
      editStoreAddress: "Busan",
      editStoreLatitude: original.latitude,
      editStoreLongitude: original.longitude,
      editStoreTimezone: original.timezone,
      originalStoreEdit: original,
    });

    it("lets a changed form through with a listed code", () => {
      expect(canGoNext(editing)).toBe(true);
      expect(canGoNext({ ...editing, editStoreCountryCode: "us" })).toBe(true);
    });

    it("blocks a changed form whose country code is not on the list", () => {
      for (const code of ["ZZ", "XX", "K1", "KOR"]) {
        expect(canGoNext({ ...editing, editStoreCountryCode: code })).toBe(false);
      }
    });

    it("lets a blank code through — it is sent as null, i.e. left unchanged", () => {
      expect(canGoNext({ ...editing, editStoreCountryCode: "" })).toBe(true);
      expect(canGoNext({ ...editing, editStoreCountryCode: "   " })).toBe(true);
    });

    it("does not check a code that will not be submitted", () => {
      const bad = { ...editing, editStoreCountryCode: "ZZ" };

      // Edit form collapsed: nothing is sent.
      expect(canGoNext({ ...bad, editExpanded: false })).toBe(true);
      // Open but untouched (a legacy store that already carries an unlisted code): nothing is sent.
      const untouched = {
        ...bad,
        editStoreAddress: original.address,
        originalStoreEdit: { ...original, countryCode: "ZZ" },
      };
      expect(canGoNext(untouched)).toBe(true);
    });

    it("still needs a selected store", () => {
      expect(canGoNext({ ...editing, selectedStoreId: "" })).toBe(false);
    });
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
