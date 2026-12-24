import { describe, expect, it, vi } from "vitest";
import { makeDevice } from "@/test/fixtures";
import { useDeviceDetailStore } from "./deviceDetailStore";

vi.mock("@/ipc/device");

/** Every state field the store held before it was split into slices (t19-c5b). */
const STATE_KEYS = [
  "device",
  "motors",
  "isLoading",
  "deviceLoadError",
  "motorsLoadError",
  "filesLoadError",
  "motorsStatusMessage",
  "isMotorPollingEnabled",
  "motorPollingIntervalMs",
  "files",
  "selectedFile",
  "fileContent",
  "isListLoading",
  "isFileLoading",
  "fileOperationsInFlight",
  "isFileSaveBlocked",
  "fileSaveBlockWarning",
  "filesStatusMessage",
  "fileSaveToken",
  "fileOriginalContent",
  "fileReadAt",
  "verificationResult",
  "isVerificationDialogOpen",
  "isRelayUnlocked",
  "relayAutoLockSecondsRemaining",
  "relayAutoLockDeadlineMs",
  "powerStatusMessage",
  "mcuReboot",
];

const ACTION_KEYS = [
  "loadDevice",
  "applyLiveStatus",
  "reset",
  "setMotorPollingEnabled",
  "setMotorPollingIntervalMs",
  "fetchMotors",
  "pollMotorState",
  "applyMotorState",
  "refreshMotors",
  "playMotion",
  "stopMotion",
  "pauseMotion",
  "repeatPlayMotion",
  "seekMotion",
  "moveMotor",
  "fetchFiles",
  "selectFile",
  "setFileContent",
  "saveFile",
  "verifyFile",
  "closeVerificationDialog",
  "unlockRelay",
  "lockRelay",
  "tickRelayAutoLock",
  "setPower",
  "rebootMcu",
  "mcuRebootAccepted",
  "clearDeviceError",
];

const INITIAL_VALUES = {
  device: null,
  motors: [],
  isLoading: false,
  deviceLoadError: null,
  motorsLoadError: null,
  filesLoadError: null,
  motorsStatusMessage: null,
  isMotorPollingEnabled: false,
  motorPollingIntervalMs: 1000,
  files: [],
  selectedFile: null,
  fileContent: "",
  isListLoading: false,
  isFileLoading: false,
  fileOperationsInFlight: 0,
  isFileSaveBlocked: false,
  fileSaveBlockWarning: null,
  filesStatusMessage: null,
  fileSaveToken: null,
  fileOriginalContent: null,
  fileReadAt: null,
  verificationResult: null,
  isVerificationDialogOpen: false,
  isRelayUnlocked: false,
  relayAutoLockSecondsRemaining: 0,
  relayAutoLockDeadlineMs: null,
  powerStatusMessage: null,
  mcuReboot: null,
};

function stateOnly() {
  const state = useDeviceDetailStore.getState() as unknown as Record<string, unknown>;
  return Object.fromEntries(Object.entries(state).filter(([, v]) => typeof v !== "function"));
}

describe("composed device detail store", () => {
  it("keeps the pre-split keys, actions and initial values", () => {
    const state = useDeviceDetailStore.getState() as unknown as Record<string, unknown>;
    const actions = Object.keys(state).filter((key) => typeof state[key] === "function");
    expect(Object.keys(stateOnly()).sort()).toEqual([...STATE_KEYS].sort());
    expect(actions.sort()).toEqual([...ACTION_KEYS].sort());
    expect(stateOnly()).toEqual(INITIAL_VALUES);
  });

  it("reset() restores every slice's initial values", () => {
    const warning = { key: "DeviceDetail_Files_Refreshing" } as never;
    useDeviceDetailStore.setState({
      device: makeDevice(),
      motors: [{ id: 1 } as never],
      isLoading: true,
      deviceLoadError: warning,
      motorsLoadError: warning,
      filesLoadError: warning,
      motorsStatusMessage: warning,
      isMotorPollingEnabled: true,
      motorPollingIntervalMs: 250,
      files: [{ path: "/a" } as never],
      selectedFile: { path: "/a" } as never,
      fileContent: "x",
      isListLoading: true,
      isFileLoading: true,
      fileOperationsInFlight: 2,
      isFileSaveBlocked: true,
      fileSaveBlockWarning: warning,
      filesStatusMessage: warning,
      fileSaveToken: "token",
      fileOriginalContent: "y",
      fileReadAt: 1,
      verificationResult: warning,
      isVerificationDialogOpen: true,
      isRelayUnlocked: true,
      relayAutoLockSecondsRemaining: 9,
      relayAutoLockDeadlineMs: 123,
      powerStatusMessage: warning,
      mcuReboot: { step: "waiting" },
    });
    // Every field really moved, so the reset below has something to undo in each slice.
    const dirty = stateOnly();
    for (const key of STATE_KEYS) {
      expect(dirty[key], key).not.toEqual(INITIAL_VALUES[key as keyof typeof INITIAL_VALUES]);
    }

    useDeviceDetailStore.getState().reset();

    expect(stateOnly()).toEqual(INITIAL_VALUES);
  });
});
