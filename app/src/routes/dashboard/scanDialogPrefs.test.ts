import { beforeEach, describe, expect, it } from "vitest";
import {
  SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY,
  readCloseOnComplete,
  writeCloseOnComplete,
} from "./scanDialogPrefs";

describe("scanDialogPrefs", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("defaults to true when nothing is stored", () => {
    expect(readCloseOnComplete()).toBe(true);
  });

  it("round trips false then true through localStorage", () => {
    writeCloseOnComplete(false);
    expect(readCloseOnComplete()).toBe(false);

    writeCloseOnComplete(true);
    expect(readCloseOnComplete()).toBe(true);
  });

  it("reads garbage in localStorage as true", () => {
    localStorage.setItem(SCAN_DIALOG_CLOSE_ON_COMPLETE_KEY, "not-a-boolean");
    expect(readCloseOnComplete()).toBe(true);
  });
});
