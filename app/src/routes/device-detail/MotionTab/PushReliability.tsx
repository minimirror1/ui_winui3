import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatByteSize } from "@/lib/format";
import { deviceMotionPushPlans } from "@/ipc/motionFiles";
import type { MotionPushEstimateDto } from "@/ipc/MotionPushEstimateDto";
import type { MotionPushPlansDto } from "@/ipc/MotionPushPlansDto";
import { useMotionTransferStore } from "@/stores/motionTransferStore";
import { estimatedDurationText, estimatedSuccessText } from "./pushEstimateText";

/** Below this a push practically never succeeds, so how long a successful one takes says nothing. */
const HOPELESS_PERCENT = 0.5;

const seconds = (ms: number) => (ms / 1000).toFixed(1);

/**
 * How much time a push may spend on getting through a bad radio link: the slider, what the chosen
 * level is expected to cost and buy for this file, and the settings it stands for. All of it comes
 * from the backend, which runs the push on the same table.
 */
export function PushReliability({
  fileSize,
  fileName,
  disabled,
}: {
  fileSize: number;
  fileName: string;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const sliderId = useId();
  const chosen = useMotionTransferStore((state) => state.reliability);
  const setReliability = useMotionTransferStore((state) => state.setReliability);
  const [plans, setPlans] = useState<MotionPushPlansDto | null>(null);
  const [failed, setFailed] = useState(false);

  const path = `Motion/${fileName.trim()}`;
  useEffect(() => {
    let current = true;
    deviceMotionPushPlans(fileSize, path).then(
      (next) => {
        if (current) {
          setPlans(next);
          setFailed(false);
        }
      },
      () => {
        if (current) {
          setPlans(null);
          setFailed(true);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [fileSize, path]);

  if (failed) {
    return (
      <p className="text-sm text-muted-foreground">{t("DeviceDetail_MotionReliability_failed")}</p>
    );
  }
  const plan = plans?.levels.find((entry) => entry.level === (chosen ?? plans.defaultLevel));
  if (!plans || !plan) {
    return null;
  }

  const levelName = t(`DeviceDetail_MotionReliability_level${plan.level}`);
  const settings: [string, string][] = [
    [
      t("DeviceDetail_MotionReliability_chunk"),
      t("DeviceDetail_MotionReliability_chunkValue", {
        size: formatByteSize(plan.chunkBytes),
        frames: plan.chunkFragments,
        chunks: plan.chunkCount,
      }),
    ],
    [t("DeviceDetail_MotionReliability_spacing"), `${plan.fragmentSpacingMs} ms`],
    [
      t("DeviceDetail_MotionReliability_ackWait"),
      t("DeviceDetail_MotionReliability_secondsExact", { seconds: seconds(plan.doneTimeoutMs) }),
    ],
    [
      t("DeviceDetail_MotionReliability_responseWait"),
      t("DeviceDetail_MotionReliability_secondsExact", {
        seconds: seconds(plan.responseTimeoutMs),
      }),
    ],
    [
      t("DeviceDetail_MotionReliability_attempts"),
      t("DeviceDetail_MotionReliability_attemptsValue", { attempts: plan.attempts }),
    ],
  ];
  const linkName = (index: number, estimate: MotionPushEstimateDto) =>
    t(`DeviceDetail_MotionReliability_link${index}`, { loss: estimate.lossPercent });

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-2 text-sm">
          <label htmlFor={sliderId}>{t("DeviceDetail_MotionReliability")}</label>
          <span className="font-semibold">{levelName}</span>
        </div>
        <input
          id={sliderId}
          type="range"
          min={plans.levels[0].level}
          max={plans.levels[plans.levels.length - 1].level}
          step={1}
          value={plan.level}
          disabled={disabled}
          aria-valuetext={levelName}
          onChange={(event) => setReliability(Number(event.target.value))}
          className="w-full accent-primary disabled:opacity-50"
        />
        <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground">
          <span>{t("DeviceDetail_MotionReliability_fastEnd")}</span>
          <span>{t("DeviceDetail_MotionReliability_safeEnd")}</span>
        </div>
      </div>

      <table className="w-full text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="pb-1 text-left font-normal">
              {t("DeviceDetail_MotionReliability_link")}
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              {t("DeviceDetail_MotionReliability_time")}
            </th>
            <th scope="col" className="pb-1 text-right font-normal">
              {t("DeviceDetail_MotionReliability_success")}
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {plan.estimates.map((estimate, index) => (
            <tr key={estimate.lossPercent}>
              <th scope="row" className="py-0.5 text-left font-normal">
                {linkName(index, estimate)}
              </th>
              <td className="py-0.5 text-right">
                {estimate.successPercent < HOPELESS_PERCENT
                  ? "—"
                  : estimatedDurationText(estimate.durationMs, t)}
              </td>
              <td className="py-0.5 text-right font-medium">
                {estimatedSuccessText(estimate.successPercent)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">{t("DeviceDetail_MotionReliability_note")}</p>
      {plans.virtualMode && (
        <p className="text-xs text-muted-foreground">
          {t("DeviceDetail_MotionReliability_virtual")}
        </p>
      )}

      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          {t("DeviceDetail_MotionReliability_settings")}
        </p>
        <dl className="flex flex-col gap-0.5 text-sm">
          {settings.map(([name, value]) => (
            <div key={name} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
