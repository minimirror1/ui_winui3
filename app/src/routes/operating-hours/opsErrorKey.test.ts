import { describe, expect, it } from "vitest";
import {
  classifyDeviceReadFailure,
  opsDeviceReadErrorDetail,
  opsDeviceReadErrorKey,
  opsErrorKey,
  type OpsDeviceReadError,
} from "./opsErrorKey";

describe("opsErrorKey", () => {
  it("maps the store_not_selected code to its i18n key", () => {
    expect(opsErrorKey("store_not_selected")).toBe("OperatingHours_Error_StoreNotSelected");
  });

  it("maps the invalid_days code (a push refused before it went out) to the hours rule", () => {
    expect(opsErrorKey("invalid_days")).toBe("OperatingHours_Error_InvalidHours");
  });

  it("returns null for an unknown or missing code", () => {
    expect(opsErrorKey(null)).toBeNull();
    expect(opsErrorKey("something_else")).toBeNull();
  });
});

describe("classifyDeviceReadFailure", () => {
  it("reads the backend's no-response sentence as no response, whatever its case or padding", () => {
    expect(classifyDeviceReadFailure("No response from device.")).toBe("noResponse");
    expect(classifyDeviceReadFailure("  no response from device  ")).toBe("noResponse");
  });

  it.each([
    "Device did not recognize the command.",
    "Device returned Unknown for GetOperateTime.",
    "Device transmitter is busy. Try again.",
    "Invalid response header.",
    "Incomplete response payload.",
    // Firmware text that only mentions a missing response is still the device talking.
    "Motor controller: no response from motor",
    "",
  ])("reads '%s' as an error from the device", (message) => {
    expect(classifyDeviceReadFailure(message)).toBe("deviceError");
  });
});

describe("opsDeviceReadErrorKey", () => {
  it.each([
    ["noResponse", "OperatingHours_Device_ReadError_NoResponse"],
    ["deviceError", "OperatingHours_Device_ReadError_DeviceError"],
    ["notStored", "OperatingHours_Device_ReadError_NotStored"],
  ] as const)("maps %s to %s", (error, key) => {
    expect(opsDeviceReadErrorKey(error)).toBe(key);
  });
});

describe("opsDeviceReadErrorDetail", () => {
  it("keeps the device's own words after the sentence", () => {
    expect(opsDeviceReadErrorDetail("deviceError", " Device did not recognize the command. ")).toBe(
      "Device did not recognize the command.",
    );
  });

  it("names an unsupported CMD in the UI language", () => {
    expect(opsDeviceReadErrorDetail("deviceError", "Unsupported CMD 0x23 (GetFile).")).toContain(
      "지원하지 않는 CMD입니다 (0x23)",
    );
  });

  it("keeps the reason there was no link, but not the no-response sentence it would only repeat", () => {
    expect(opsDeviceReadErrorDetail("noResponse", "Not connected to a serial port")).toBe(
      "Not connected to a serial port",
    );
    expect(opsDeviceReadErrorDetail("noResponse", "No response from device.")).toBeNull();
  });

  it("has nothing to add for a device that simply holds no schedule, or for a blank message", () => {
    expect(opsDeviceReadErrorDetail("notStored", "OK")).toBeNull();
    for (const error of [
      "noResponse",
      "deviceError",
    ] as const satisfies readonly OpsDeviceReadError[]) {
      expect(opsDeviceReadErrorDetail(error, "   ")).toBeNull();
    }
  });
});
