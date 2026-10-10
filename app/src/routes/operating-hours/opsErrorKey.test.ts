import { describe, expect, it } from "vitest";
import { opsErrorKey } from "./opsErrorKey";

describe("opsErrorKey", () => {
  it("maps the store_not_selected code to its i18n key", () => {
    expect(opsErrorKey("store_not_selected")).toBe("OperatingHours_Error_StoreNotSelected");
  });

  it("returns null for an unknown or missing code", () => {
    expect(opsErrorKey(null)).toBeNull();
    expect(opsErrorKey("something_else")).toBeNull();
  });
});
