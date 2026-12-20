import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { useDeviceDisplayName } from "@/lib/useDeviceDisplayName";
import { OPS_DAY_ORDER } from "../dayMeta";
import { dayText, daysText, lineText, shortDate } from "../dateOverride/text";
import { RadioCard } from "../RadioCard";
import { deviceIdText } from "./model";

/** What the dialog needs of a held-back send — the store's `OpsOverrideConflict`. */
interface Conflict {
  target: "one" | "all";
  deviceIds: number[];
  devices: ConflictDevice[];
}

interface ConflictDevice {
  deviceId: number;
  lines: {
    day: string;
    date: string;
    overrideId: string;
    title: string;
    value: { closed: boolean; openMinutes: number; closeMinutes: number };
  }[];
}

type Choice = "keepOverrides" | "overwriteExclude";

const overrideCount = (device: ConflictDevice) => new Set(device.lines.map((line) => line.overrideId)).size;

/**
 * Asked before a weekly send reaches a device under a date override: which schedule should win there. It only hands
 * the answer to `onChoose` (or `onCancel`, on Esc too) — the send is `DevicePane`'s.
 */
export function OverrideConflictDialog({
  conflict,
  onChoose,
  onCancel,
}: {
  conflict: Conflict;
  onChoose: (choice: Choice) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const [choice, setChoice] = useState<Choice>("keepOverrides");
  const keepRef = useRef<HTMLInputElement>(null);
  const { devices } = conflict;
  const [first] = devices;
  const firstName = useDeviceDisplayName(first.deviceId);
  const one = conflict.target === "one";
  const overrideDays = OPS_DAY_ORDER.filter((day) => first.lines.some((line) => line.day === day));
  const freeDays = OPS_DAY_ORDER.filter((day) => !overrideDays.includes(day));
  const count = devices.length;
  const rest = conflict.deviceIds.length - count;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()} size="lg" initialFocusRef={keepRef}>
      <DialogHeader>
        <DialogTitle>
          {one
            ? t("OperatingHours_OverrideConflict_Title_One")
            : t("OperatingHours_OverrideConflict_Title_Many", { count })}
        </DialogTitle>
        <DialogDescription>
          {one
            ? t("OperatingHours_OverrideConflict_Desc_One", {
                device: `${deviceIdText(first.deviceId)} ${firstName}`,
                count: overrideCount(first),
              })
            : t(
                rest > 0
                  ? "OperatingHours_OverrideConflict_Desc_Many"
                  : "OperatingHours_OverrideConflict_Desc_Many_NoRest",
                { count, rest },
              )}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="space-y-3 text-sm">
        <section aria-labelledby={`${ids}-affected`} className="rounded-md border border-border px-3 py-2">
          <h3 id={`${ids}-affected`} className="mb-1 text-xs font-semibold text-muted-foreground">
            {t("OperatingHours_OverrideConflict_Affected")}
          </h3>
          {one ? <Lines device={first} /> : devices.map((device) => <DeviceLines key={device.deviceId} device={device} />)}
        </section>

        <div
          role="radiogroup"
          aria-label={t("OperatingHours_OverrideConflict_Choices")}
          className="space-y-2"
        >
          <RadioCard
            ref={keepRef}
            name={`${ids}-choice`}
            checked={choice === "keepOverrides"}
            onSelect={() => setChoice("keepOverrides")}
            descriptionId={`${ids}-keep`}
            title={t("OperatingHours_OverrideConflict_OptionA_Title")}
            badge={t("OperatingHours_OverrideConflict_OptionA_Recommended")}
          >
            {!one
              ? t("OperatingHours_OverrideConflict_OptionA_Body_Many", { count })
              : freeDays.length === 0
                ? t("OperatingHours_OverrideConflict_OptionA_Body_AllDays")
                : t("OperatingHours_OverrideConflict_OptionA_Body", {
                    freeDays: daysText(freeDays, t),
                    overrideDays: daysText(overrideDays, t),
                  })}
          </RadioCard>
          <RadioCard
            name={`${ids}-choice`}
            checked={choice === "overwriteExclude"}
            onSelect={() => setChoice("overwriteExclude")}
            descriptionId={`${ids}-overwrite`}
            title={t(
              one
                ? "OperatingHours_OverrideConflict_OptionB_Title"
                : "OperatingHours_OverrideConflict_OptionB_Title_Many",
            )}
          >
            {one
              ? t("OperatingHours_OverrideConflict_OptionB_Body", { count: overrideCount(first) })
              : t("OperatingHours_OverrideConflict_OptionB_Body_Many", { count })}
          </RadioCard>
        </div>
        <p className="text-xs text-muted-foreground">{t("OperatingHours_OverrideConflict_Common")}</p>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          {t("OperatingHours_OverrideConflict_Cancel")}
        </Button>
        <Button onClick={() => onChoose(choice)} icon={<Send size={14} aria-hidden="true" />}>
          {t("OperatingHours_OverrideConflict_Confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function DeviceLines({ device }: { device: ConflictDevice }) {
  const { t } = useTranslation();
  const name = useDeviceDisplayName(device.deviceId);
  return (
    <Disclosure
      summary={t("OperatingHours_OverrideConflict_Device", {
        device: `${deviceIdText(device.deviceId)} ${name}`,
        count: overrideCount(device),
      })}
      className="[&>button]:font-normal"
    >
      <div className="pb-1 pl-5">
        <Lines device={device} />
      </div>
    </Disclosure>
  );
}

function Lines({ device }: { device: ConflictDevice }) {
  const { t } = useTranslation();
  return (
    <ul className="space-y-0.5">
      {device.lines.map((line) => (
        <li key={line.day} className="flex flex-wrap gap-x-3 tabular-nums">
          <span className="font-medium">
            {dayText(line.date, t)} {shortDate(line.date)}
          </span>
          <span className="mr-auto">{line.title || t("DateOverride_Untitled")}</span>
          <span className="font-medium text-[var(--ops-override)]">{lineText(line.value, t)}</span>
        </li>
      ))}
    </ul>
  );
}
