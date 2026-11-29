import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Hash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { MotorDto } from "@/ipc/MotorDto";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { angleToRaw } from "@/lib/motor";
import { cn } from "@/lib/cn";
import { motorErrorBrush } from "@/lib/color";
import { DetailMessageText } from "./DetailMessageText";

/** `MotorPollingIntervals` — the WinUI `ComboBox`'s fixed item list, 250–5000ms. */
const POLLING_INTERVALS_MS = [250, 500, 1000, 2000, 5000];

/** Keys that move a range input's thumb — same set `MotionControlCard`'s seek slider commits on. */
const COMMIT_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/**
 * Port of the motor card (`DeviceDetailPage.xaml:347-476`): count + status caption, the
 * polling toggle/interval/refresh controls, and the motor grid itself.
 */
export function MotorGrid({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const motors = useDeviceDetailStore((state) => state.motors);
  const statusMessage = useDeviceDetailStore((state) => state.motorsStatusMessage);
  const isPollingEnabled = useDeviceDetailStore((state) => state.isMotorPollingEnabled);
  const intervalMs = useDeviceDetailStore((state) => state.motorPollingIntervalMs);
  const setMotorPollingEnabled = useDeviceDetailStore((state) => state.setMotorPollingEnabled);
  const setMotorPollingIntervalMs = useDeviceDetailStore((state) => state.setMotorPollingIntervalMs);
  const refreshMotors = useDeviceDetailStore((state) => state.refreshMotors);

  // Error tiles surface first; Array#sort is stable, so the non-error order is preserved.
  const sortedMotors = [...motors].sort((a, b) => Number(b.isError) - Number(a.isError));

  return (
    <div className="space-y-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{t("DeviceDetail_Motors")}</h2>
            <span className="rounded-full bg-[hsl(var(--muted))] px-2 text-xs">{motors.length}</span>
          </div>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">
            <DetailMessageText message={statusMessage} />
          </p>
        </div>

        <div className="flex items-end gap-3">
          <label className="flex items-center gap-2 text-xs">
            {t("DeviceDetail_Polling")}
            <Switch
              checked={isPollingEnabled}
              onCheckedChange={setMotorPollingEnabled}
              aria-label={t("DeviceDetail_Polling")}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[hsl(var(--muted-foreground))]">
            {t("DeviceDetail_IntervalMs")}
            <Select
              aria-label={t("DeviceDetail_IntervalMs")}
              value={intervalMs}
              disabled={!isPollingEnabled}
              onChange={(event) => setMotorPollingIntervalMs(Number(event.target.value))}
            >
              {POLLING_INTERVALS_MS.map((ms) => (
                <option key={ms} value={ms}>
                  {ms}
                </option>
              ))}
            </Select>
          </label>
          <Button type="button" variant="outline" onClick={() => void refreshMotors(deviceId)}>
            {t("DeviceDetail_Refresh")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {sortedMotors.map((motor) => (
          <MotorTile key={motor.id} motor={motor} deviceId={deviceId} />
        ))}
      </div>
    </div>
  );
}

function MotorTile({ motor, deviceId }: { motor: MotorDto; deviceId: number }) {
  const { t } = useTranslation();
  const moveMotor = useDeviceDetailStore((state) => state.moveMotor);

  // `Slider_PointerCaptureLost`'s commit pattern (`MotionControlCard`'s seek slider mirrors the
  // same thing): dragging only previews the angle locally, and the committed value resets once
  // the store's `anglePosition` moves — from this tile's own commit or from a poll tick.
  const [dragAngle, setDragAngle] = useState<number | null>(null);
  useEffect(() => setDragAngle(null), [motor.anglePosition]);
  const sliderAngle = dragAngle ?? motor.anglePosition;

  return (
    <div className="flex overflow-hidden rounded-md border border-[hsl(var(--border))]">
      <span
        className="w-[3px]"
        style={{ backgroundColor: motorErrorBrush(motor.isError) }}
        aria-hidden="true"
      />
      <div className="flex-1 space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <span aria-hidden="true" className="text-[hsl(var(--muted-foreground))]">
              <Hash size={12} aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold">{motor.displayId}</span>
          </span>
          {/* ISA-101 calm colours (`lib/statusTone.ts`): a healthy motor is a plain outlined word, only an error is red + icon. */}
          <span
            data-tone={motor.isError ? "fault" : "neutral"}
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold",
              motor.isError
                ? "text-white"
                : "border border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))]",
            )}
            style={motor.isError ? { backgroundColor: motorErrorBrush(true) } : undefined}
          >
            {motor.isError && <AlertTriangle size={12} aria-hidden="true" />}
            {motor.isError ? t("DeviceCard_Status_Error") : t("DeviceDetail_ErrorNormal")}
          </span>
        </div>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{motor.motorType}</p>
        <div>
          <div className="flex justify-between text-xs text-[hsl(var(--muted-foreground))]">
            <span>{t("MotorGrid_Position")}</span>
            <span>{motor.positionDisplay}</span>
          </div>
          <input
            type="range"
            aria-label={t("MotorGrid_PositionLabel", { motor: motor.displayId })}
            min={motor.minAngle}
            max={motor.maxAngle}
            value={sliderAngle}
            onChange={(event) => setDragAngle(Number(event.target.value))}
            onPointerUp={(event) =>
              void moveMotor(
                deviceId,
                motor.id,
                angleToRaw(motor, Number((event.target as HTMLInputElement).value)),
              )
            }
            onKeyUp={(event) => {
              if (COMMIT_KEYS.has(event.key)) {
                void moveMotor(
                  deviceId,
                  motor.id,
                  angleToRaw(motor, Number(event.currentTarget.value)),
                );
              }
            }}
            className="w-full"
          />
        </div>
      </div>
    </div>
  );
}
