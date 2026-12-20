import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import i18n from "@/i18n";
import zhJson from "@/i18n/zh.json";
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

  it.each([
    ["ko", ["오픈", "마감", "휴무"]],
    ["en", ["Open", "Close", "Closed"]],
    ["zh", [zhJson.OperatingHours_Column_Open, zhJson.OperatingHours_Column_Close, "休息"]],
  ] as const)("heads the third column with the edit column's 휴무 word (%s)", async (lang, expected) => {
    await act(async () => {
      await i18n.changeLanguage(lang);
    });
    try {
      render(<DeviceDaysTable notReadHintId="hint-id" />);
      const open = screen.getByText(expected[0]);
      const header = Array.from(open.parentElement!.children).slice(1).map((cell) => cell.textContent);
      expect(header).toEqual(expected);
    } finally {
      await act(async () => {
        await i18n.changeLanguage("ko");
      });
    }
  });

  it("leaves a day not read yet empty in the 휴무 column, with no dash", () => {
    render(<DeviceDaysTable notReadHintId="hint-id" />);

    for (const group of screen.getAllByRole("group")) {
      const cells = Array.from(group.children).slice(1).map((cell) => cell.textContent);
      expect(cells).toEqual(["--:--", "--:--", ""]);
    }
  });
});
