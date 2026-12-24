import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { useToastStore } from "@/stores/toastStore";
import { localizeRawErrorMessage } from "./invoke";
import {
  apiKeyGetPresence,
  apiKeySet,
  apiKeySetQuiet,
  backendConnectionTestQuiet,
  backendCreateStore,
  backendSaveSettings,
  backendSaveSettingsQuiet,
  backendTasksSetAllowed,
} from "./backend";
import {
  deviceGetMotors,
  deviceMotionCtrl,
  deviceMoveMotor,
  devicePing,
  devicePowerCtrl,
  deviceRebootMcu,
  deviceScan,
} from "./device";
import {
  opsCompareDevice,
  opsLoadFromServer,
  opsPushToServer,
  opsSendToDevice,
} from "./operatingHours";
import {
  savedDevicesClear,
  savedDevicesLoad,
  savedDevicesOpenFile,
  savedDevicesSave,
} from "./savedDevices";
import { listSerialPorts, serialConnect, serialDisconnect } from "./serial";
import {
  trafficBackendClearCounts,
  trafficBackendDemoRecord,
  trafficBackendSnapshot,
} from "./serverMonitor";
import {
  getAppSettings,
  setLastPortAutoConnect,
  settingsOpenFile,
  setVirtualMode,
  timeSyncNow,
} from "./settings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(tauriInvoke);

const DAYS = [{ dayOfWeek: "Mon", openMinutes: 540, closeMinutes: 1320 }];

// "toast": the wrapper surfaces the rejection. "silent": the caller owns the error UI (boot/poll
// reads), so the wrapper must not toast. `why` ends up in the test title to keep the reason.
type Row = {
  name: string;
  why?: string;
  call: () => Promise<unknown>;
  message: string;
  policy: "toast" | "silent";
};

const titleOf = ({ name, why, policy }: Row) =>
  policy === "toast"
    ? `toasts a rejected ${name}${why ? ` (${why})` : ""}`
    : `stays silent on a rejected ${name}${why ? ` — ${why}` : ""}`;

beforeEach(() => {
  invokeMock.mockReset();
  useToastStore.setState({ toasts: [] });
});

function routingCases(rows: Row[]) {
  // `%s` over the tuple's title: `$title` would quote and truncate long titles.
  it.each(rows.map((row): [string, Row] => [titleOf(row), row]))(
    "%s",
    async (_title, { call, message, policy }) => {
      invokeMock.mockRejectedValue(new Error(message));

      await expect(call()).rejects.toThrow(message);

      if (policy === "toast") {
        expect(useToastStore.getState().toasts).toEqual([
          expect.objectContaining({ message: localizeRawErrorMessage(message) }),
        ]);
      } else {
        expect(useToastStore.getState().toasts).toHaveLength(0);
      }
    },
  );
}

describe("ipc/backend — Phase 18 toast routing", () => {
  routingCases([
    {
      name: "backendSaveSettings",
      call: () =>
        backendSaveSettings({
          isSyncEnabled: true,
          baseUrl: "",
          bearerToken: "",
          storeId: "",
          storeName: "",
          storeCountryCode: "",
          pcId: "",
          pcName: "",
          softwareVersion: "",
          deviceObjectMappings: [],
          serverObjects: [],
          syncIntervalSeconds: 5,
        }),
      message: "save failed",
      policy: "toast",
    },
    {
      name: "apiKeySet",
      call: () => apiKeySet("abc"),
      message: "keyring unavailable",
      policy: "toast",
    },
    {
      name: "backendCreateStore",
      why: "setup wizard mutation — the wizard shows the failure inline",
      call: () =>
        backendCreateStore({
          storeName: "s",
          countryCode: "KR",
          address: "",
          latitude: 0,
          longitude: 0,
          timezone: "",
          operateTimes: [],
        }),
      message: "create store failed",
      policy: "silent",
    },
    {
      name: "apiKeySetQuiet",
      why: "setup wizard — inline KeyStore error block",
      call: () => apiKeySetQuiet("abc"),
      message: "keyring unavailable",
      policy: "silent",
    },
    {
      name: "backendSaveSettingsQuiet",
      why: "setup wizard — inline commit-runner error",
      call: () =>
        backendSaveSettingsQuiet({
          isSyncEnabled: true,
          baseUrl: "",
          bearerToken: "",
          storeId: "",
          storeName: "",
          storeCountryCode: "",
          pcId: "",
          pcName: "",
          softwareVersion: "",
          deviceObjectMappings: [],
          serverObjects: [],
          syncIntervalSeconds: 5,
        }),
      message: "save failed",
      policy: "silent",
    },
    {
      name: "backendConnectionTestQuiet",
      why: "setup wizard — inline check status",
      call: () => backendConnectionTestQuiet(null),
      message: "Connection test already running.",
      policy: "silent",
    },
    {
      name: "apiKeyGetPresence",
      why: "boot presence read",
      call: () => apiKeyGetPresence(),
      message: "no Tauri runtime",
      policy: "silent",
    },
    {
      name: "backendTasksSetAllowed",
      why: "fires on every boot, not just a UI toggle",
      call: () => backendTasksSetAllowed(true),
      message: "http client build failed",
      policy: "silent",
    },
  ]);
});

describe("ipc/device — Phase 18 toast routing", () => {
  routingCases([
    {
      name: "devicePing",
      why: "user-triggered, not a poller",
      call: () => devicePing(1),
      message: "device unreachable",
      policy: "toast",
    },
    {
      name: "deviceScan",
      why: "user-triggered via the Start Scan button",
      call: () => deviceScan(1, 10),
      message: "no port connected",
      policy: "toast",
    },
    {
      name: "deviceMotionCtrl command",
      call: () => deviceMotionCtrl(1, "Play"),
      message: "motion ctrl refused",
      policy: "toast",
    },
    {
      name: "deviceMoveMotor command",
      call: () => deviceMoveMotor(1, 2, 90),
      message: "move failed",
      policy: "toast",
    },
    {
      name: "devicePowerCtrl command",
      call: () => devicePowerCtrl(1, "On"),
      message: "power ctrl refused",
      policy: "toast",
    },
    {
      name: "deviceRebootMcu command",
      call: () => deviceRebootMcu(1),
      message: "not connected to a serial port",
      policy: "toast",
    },
    {
      name: "deviceGetMotors",
      why: "periodic refresh read",
      call: () => deviceGetMotors(1),
      message: "motors unavailable",
      policy: "silent",
    },
  ]);
});

describe("ipc/operatingHours — Phase 18 toast routing", () => {
  routingCases([
    {
      name: "opsPushToServer",
      call: () => opsPushToServer(DAYS),
      message: "server unreachable",
      policy: "toast",
    },
    {
      name: "opsSendToDevice",
      call: () => opsSendToDevice(1, DAYS),
      message: "device write failed",
      policy: "toast",
    },
    {
      name: "opsCompareDevice",
      call: () => opsCompareDevice(1, DAYS),
      message: "compare failed",
      policy: "toast",
    },
    {
      name: "opsLoadFromServer",
      why: "runs on page mount",
      call: () => opsLoadFromServer(),
      message: "no Tauri runtime",
      policy: "silent",
    },
  ]);
});

describe("ipc/savedDevices — toast routing", () => {
  routingCases([
    {
      name: "savedDevicesSave",
      call: () => savedDevicesSave([]),
      message: "저장 실패",
      policy: "toast",
    },
    {
      name: "savedDevicesClear",
      call: () => savedDevicesClear(),
      message: "삭제 실패",
      policy: "toast",
    },
    {
      name: "savedDevicesLoad",
      why: "the dashboard has its own loadError notice",
      call: () => savedDevicesLoad(),
      message: "파일이 손상되었습니다",
      policy: "silent",
    },
    {
      name: "savedDevicesOpenFile",
      call: () => savedDevicesOpenFile(),
      message: "열기 실패",
      policy: "toast",
    },
  ]);
});

describe("ipc/serial — Phase 18 toast routing", () => {
  routingCases([
    {
      name: "serialConnect",
      why: "inline ConnectErrorBlock owns the error",
      call: () => serialConnect({ port: "COM1", baudRate: 115_200, virtualMode: false, linkKind: "xbee" }),
      message: "port busy",
      policy: "silent",
    },
    {
      name: "serialDisconnect",
      call: () => serialDisconnect(),
      message: "not connected",
      policy: "toast",
    },
    {
      name: "listSerialPorts",
      why: "boot/refresh read",
      call: () => listSerialPorts(),
      message: "no Tauri runtime",
      policy: "silent",
    },
  ]);
});

describe("ipc/serverMonitor — Phase 18 toast routing", () => {
  routingCases([
    {
      name: "trafficBackendClearCounts",
      call: () => trafficBackendClearCounts(),
      message: "clear failed",
      policy: "toast",
    },
    {
      name: "trafficBackendDemoRecord",
      call: () => trafficBackendDemoRecord(),
      message: "demo record failed",
      policy: "toast",
    },
    {
      name: "trafficBackendSnapshot",
      why: "mount/poll read",
      call: () => trafficBackendSnapshot(),
      message: "no Tauri runtime",
      policy: "silent",
    },
  ]);
});

describe("ipc/settings — Phase 18 toast routing (sibling mutations to settingsPatch)", () => {
  routingCases([
    {
      name: "setVirtualMode",
      call: () => setVirtualMode(true),
      message: "toggle failed",
      policy: "toast",
    },
    {
      name: "setLastPortAutoConnect",
      call: () => setLastPortAutoConnect(true),
      message: "toggle failed",
      policy: "toast",
    },
    {
      name: "timeSyncNow",
      call: () => timeSyncNow(),
      message: "sync failed",
      policy: "toast",
    },
    {
      name: "settingsOpenFile",
      call: () => settingsOpenFile(),
      message: "open failed",
      policy: "toast",
    },
    {
      name: "getAppSettings",
      why: "boot read",
      call: () => getAppSettings(),
      message: "no Tauri runtime",
      policy: "silent",
    },
  ]);
});
