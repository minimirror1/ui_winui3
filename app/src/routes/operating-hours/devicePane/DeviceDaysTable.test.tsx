import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { OPS_DAY_META } from "../dayMeta";
import { DeviceDaysTable } from "./DeviceDaysTable";

describe("DeviceDaysTable (smoke)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("shows the not-read hint under the given id before anything is read", () => {
    render(<DeviceDaysTable notReadHintId="hint-id" />);

    const hint = screen.getByText(
      i18n.t("OperatingHours_Device_NotReadHint", { button: i18n.t("OperatingHours_Device_RereadShort") }),
    );
    expect(hint.id).toBe("hint-id");
  });

  it("renders one day group per day and a read error as an alert with its troubleshoot link", () => {
    useOperatingHoursStore.setState({
      deviceDays: OPS_DAY_META.map((meta) => ({
        dayKey: meta.key,
        openMinutes: 540,
        closeMinutes: 1320,
        isClosed: false,
        hasData: true,
        isDiff: false,
      })),
      deviceStatusBadge: "err",
      deviceReadError: "noResponse",
    });

    render(<DeviceDaysTable notReadHintId="hint-id" />);

    expect(screen.getAllByRole("group")).toHaveLength(OPS_DAY_META.length);
    expect(screen.getByRole("alert").textContent).toBe(i18n.t("OperatingHours_Device_ReadError_NoResponse"));
    expect(screen.getByRole("button", { name: i18n.t("Troubleshoot_ViewLink") })).toBeTruthy();
    expect(document.getElementById("hint-id")).toBeNull();
  });
});
