import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { intToPaddedId } from "@/lib/format";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { CompareResultsList } from "./CompareResultsList";

describe("CompareResultsList (smoke)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("renders nothing until a compare-all has finished", () => {
    const { container } = render(<CompareResultsList />);

    expect(container.innerHTML).toBe("");
  });

  it("lists each device's verdict as a chip and offers the dialog again", () => {
    useOperatingHoursStore.setState({
      compareFinishedAt: Date.now(),
      compareResults: [
        { deviceId: 3, status: "match", days: [], message: "", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
        { deviceId: 4, status: "diff", days: [], message: "", deviceTimezoneOffsetMinutes: null, expectedTimezoneOffsetMinutes: null, timezoneOffsetMismatch: false },
      ],
    });

    render(<CompareResultsList />);

    expect(screen.getByRole("button", { name: i18n.t("OperatingHours_RangeStatus_Reopen") })).toBeTruthy();
    const diffChip = screen.getByRole("button", {
      name: `#${intToPaddedId(4)} ${i18n.t("OperatingHours_Compare_Status_Diff")}`,
    });
    expect(diffChip.getAttribute("title")).toBe(i18n.t("OperatingHours_Compare_Status_Diff"));
    expect(screen.getByRole("button", { name: new RegExp(`^#${intToPaddedId(3)} `) })).toBeTruthy();
  });
});
