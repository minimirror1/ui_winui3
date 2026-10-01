import type { BackendObjectSummaryDto } from "@/ipc/BackendObjectSummaryDto";
import type { BackendPcSummaryDto } from "@/ipc/BackendPcSummaryDto";

export type WizardMode = "select" | "new";

/** `OperateTimeEntry` — one row of a new store's weekly opening hours. */
export interface OperateTimeEntry {
  dayOfWeek: string;
  openTime: string;
  closeTime: string;
}

export const DEFAULT_OPERATE_TIMES: OperateTimeEntry[] = [
  "MON",
  "TUE",
  "WED",
  "THU",
  "FRI",
  "SAT",
  "SUN",
].map((dayOfWeek) => ({ dayOfWeek, openTime: "09:00", closeTime: "18:00" }));

/** `OperationStatusOptions` — shared by the Object step's operation-status dropdown. */
export const OPERATION_STATUS_OPTIONS = ["PLAY", "STOP", "REPEAT"] as const;

/**
 * The wizard's full form state — one `useState` object standing in for
 * `BackendRegistrationViewModel`'s ~30 `[ObservableProperty]` fields. A fresh instance is created
 * each time the dialog opens (mirrors `new BackendRegistrationViewModel(...)` per open) and
 * discarded on close/finish.
 */
export interface RegistrationFormState {
  step: 1 | 2 | 3;
  mode: WizardMode;
  editExpanded: boolean;
  busy: boolean;
  statusMessage: string;

  // Step 1 — Store
  selectedStoreId: string;
  editStoreName: string;
  editStoreCountryCode: string;
  editStoreAddress: string;
  editStoreLatitude: string;
  editStoreLongitude: string;
  editStoreTimezone: string;
  newStoreName: string;
  newStoreCountryCode: string;
  newStoreAddress: string;
  newStoreLatitude: string;
  newStoreLongitude: string;
  newStoreTimezone: string;
  operateTimes: OperateTimeEntry[];

  // Step 2 — PC
  availablePcs: BackendPcSummaryDto[];
  selectedPcId: string;
  editPcName: string;
  editPcSwVersion: string;
  newPcName: string;
  newPcSwVersion: string;

  // Step 3 — Object
  availableObjects: BackendObjectSummaryDto[];
  selectedObjectId: string;
  editObjectName: string;
  editObjectStartTime: string;
  editObjectEndTime: string;
  editObjectOperationStatus: string;
  editObjectBoardId: string;
  editObjectBoardType: string;
  editObjectFirmwareVersion: string;
  newObjectName: string;
  newObjectStartTime: string;
  newObjectEndTime: string;
  newObjectOperationStatus: string;
  newObjectBoardId: string;
  newObjectBoardType: string;
  newObjectFirmwareVersion: string;

  // Accumulated across steps — `RegistrationResult`'s fields plus the edit-detection snapshot.
  resolvedStoreId: string;
  resolvedStoreName: string | null;
  resolvedCountryCode: string | null;
  resolvedPcId: string;
  resolvedPcName: string | null;
  originalStoreEdit: StoreEditSnapshot | null;
}

export interface StoreEditSnapshot {
  name: string;
  countryCode: string;
  address: string;
  latitude: string;
  longitude: string;
  timezone: string;
}

export function createInitialFormState(): RegistrationFormState {
  return {
    step: 1,
    mode: "select",
    editExpanded: false,
    busy: false,
    statusMessage: "",

    selectedStoreId: "",
    editStoreName: "",
    editStoreCountryCode: "",
    editStoreAddress: "",
    editStoreLatitude: "",
    editStoreLongitude: "",
    editStoreTimezone: "",
    newStoreName: "",
    newStoreCountryCode: "",
    newStoreAddress: "",
    newStoreLatitude: "",
    newStoreLongitude: "",
    newStoreTimezone: "",
    operateTimes: DEFAULT_OPERATE_TIMES.map((entry) => ({ ...entry })),

    availablePcs: [],
    selectedPcId: "",
    editPcName: "",
    editPcSwVersion: "",
    newPcName: "",
    newPcSwVersion: "",

    availableObjects: [],
    selectedObjectId: "",
    editObjectName: "",
    editObjectStartTime: "",
    editObjectEndTime: "",
    editObjectOperationStatus: "",
    editObjectBoardId: "",
    editObjectBoardType: "",
    editObjectFirmwareVersion: "",
    newObjectName: "",
    newObjectStartTime: "",
    newObjectEndTime: "",
    newObjectOperationStatus: "PLAY",
    newObjectBoardId: "",
    newObjectBoardType: "",
    newObjectFirmwareVersion: "",

    resolvedStoreId: "",
    resolvedStoreName: null,
    resolvedCountryCode: null,
    resolvedPcId: "",
    resolvedPcName: null,
    originalStoreEdit: null,
  };
}

export function storeEditSnapshot(state: RegistrationFormState): StoreEditSnapshot {
  return {
    name: state.editStoreName,
    countryCode: state.editStoreCountryCode,
    address: state.editStoreAddress,
    latitude: state.editStoreLatitude,
    longitude: state.editStoreLongitude,
    timezone: state.editStoreTimezone,
  };
}

function snapshotsEqual(a: StoreEditSnapshot, b: StoreEditSnapshot): boolean {
  return (
    a.name === b.name &&
    a.countryCode === b.countryCode &&
    a.address === b.address &&
    a.latitude === b.latitude &&
    a.longitude === b.longitude &&
    a.timezone === b.timezone
  );
}

/** `HasAnyStoreEdit` — whether the edit form differs from the values it was populated with. */
export function hasAnyStoreEdit(state: RegistrationFormState): boolean {
  const current = storeEditSnapshot(state);
  const original = state.originalStoreEdit ?? {
    name: "",
    countryCode: "",
    address: "",
    latitude: "",
    longitude: "",
    timezone: "",
  };
  return !snapshotsEqual(current, original);
}

/** `HasAnyPcEdit`. */
export function hasAnyPcEdit(state: RegistrationFormState): boolean {
  return state.editPcName.trim() !== "" || state.editPcSwVersion.trim() !== "";
}

/** `HasAnyObjectEdit`. */
export function hasAnyObjectEdit(state: RegistrationFormState): boolean {
  return (
    state.editObjectName.trim() !== "" ||
    state.editObjectStartTime.trim() !== "" ||
    state.editObjectEndTime.trim() !== "" ||
    state.editObjectBoardId.trim() !== "" ||
    state.editObjectBoardType.trim() !== "" ||
    state.editObjectFirmwareVersion.trim() !== "" ||
    state.editObjectOperationStatus.trim() !== ""
  );
}
