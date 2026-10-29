import { isValidCountryCode } from "@/lib/countries";
import { parseInvariantFloat } from "./invariantFloat";
import { hasAnyStoreEdit, type RegistrationFormState } from "./types";

/**
 * The edit form's country code only goes out with `backendUpdateStore` when the form is open and
 * changed (`processStoreStep`), and a blank one goes out as `null` ("leave it as is") — so only a
 * non-blank code in a form that will be submitted has to be on the ISO 3166-1 list.
 */
function isEditCountryCodeAcceptable(state: RegistrationFormState): boolean {
  const submitted = state.editExpanded && hasAnyStoreEdit(state);
  return (
    !submitted ||
    state.editStoreCountryCode.trim() === "" ||
    isValidCountryCode(state.editStoreCountryCode)
  );
}

/**
 * `CanGoNext` — the gate behind the Next/Finish button, pulled out as a pure function so step
 * navigation and the lat/lng invariant-parse gate can be unit tested without mounting the dialog.
 */
export function canGoNext(state: RegistrationFormState): boolean {
  if (state.step === 1) {
    if (state.mode === "select") {
      return state.selectedStoreId !== "" && isEditCountryCodeAcceptable(state);
    }
    return (
      state.newStoreName.trim() !== "" &&
      isValidCountryCode(state.newStoreCountryCode) &&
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
