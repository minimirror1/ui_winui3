import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import { intToPaddedId } from "@/lib/format";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { DeviceSendStatus } from "./DeviceSendStatus";
import { SEND_BLOCKED_REASON_ID } from "./model";

describe("DeviceSendStatus (smoke)", () => {
  beforeEach(() => {
    useOperatingHoursStore.getState().reset();
  });

  it("explains why the sends are off under the shared id, with the load again", () => {
    render(<DeviceSendStatus />);

    const note = document.getElementById(SEND_BLOCKED_REASON_ID);
    expect(note?.textContent).toContain(i18n.t("OperatingHours_Device_SendBlocked_NotLoaded"));
    expect(screen.getByRole("button", { name: i18n.t("OperatingHours_Server_LoadButton") })).toBeTruthy();
  });

  it("marks a partial batch as a warning and lists the failed device as a chip", () => {
    useOperatingHoursStore.setState({
      batchSendResults: [
        { deviceId: 1, success: true },
        { deviceId: 2, success: false },
      ],
      batchResultMessage: "1/2",
      batchSendFinishedAt: Date.now(),
    });

    const { container } = render(<DeviceSendStatus />);

    expect(container.querySelector('[data-tone="warning"]')).not.toBeNull();
    const chip = screen.getByRole("button", { name: `#${intToPaddedId(2)}` });
    expect(chip.getAttribute("title")).toBe(
      i18n.t("OperatingHours_Device_SendFailed", { deviceId: intToPaddedId(2) }),
    );
  });
});
