import { parseInvariantFloat } from "./invariantFloat";
import type { RegistrationFormState } from "./types";

/**
 * `CanGoNext` — the gate behind the Next/Finish button, pulled out as a pure function so step
 * navigation and the lat/lng invariant-parse gate can be unit tested without mounting the dialog.
 */
export function canGoNext(state: RegistrationFormState): boolean {
  if (state.step === 1) {
    if (state.mode === "select") {
      return state.selectedStoreId !== "";
    }
    return (
      state.newStoreName.trim() !== "" &&
      state.newStoreCountryCode.trim() !== "" &&
      state.newStoreAddress.trim() !== "" &&
      parseInvariantFloat(state.newStoreLatitude) !== null &&
      parseInvariantFloat(state.newStoreLongitude) !== null &&
      state.newStoreTimezone.trim() !== ""
    );
  }

  if (state.step === 2) {
    if (state.mode === "select") {
      return state.selectedPcId !== "";
    }
    return state.newPcName.trim() !== "" && state.newPcSwVersion.trim() !== "";
  }

  if (state.mode === "select") {
    return state.selectedObjectId !== "";
  }
  return (
    state.newObjectName.trim() !== "" &&
    state.newObjectStartTime.trim() !== "" &&
    state.newObjectEndTime.trim() !== "" &&
    state.newObjectBoardId.trim() !== "" &&
    state.newObjectBoardType.trim() !== "" &&
    state.newObjectFirmwareVersion.trim() !== ""
  );
}
