import { useEffect, useId, useState } from "react";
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

/** Firmware motor status names (`decode_motor_status`) → the localized cause on an error tile. */
const MOTOR_STATUS_KEY: Record<string, string> = {
  Error: "MotorStatus_Error",
  Overload: "MotorStatus_Overload",
  Disconnected: "MotorStatus_Disconnected",
};

/**
 * Port of the motor card (`DeviceDetailPage.xaml:347-476`): count + status caption, the
 * polling toggle/interval/refresh controls, and the motor grid itself.
 *
 * Moving a motor is physical, so the sliders stay disabled until 「모터 수동 조작」 is switched
 * on. The switch is per visit: the Inspect panel unmounts when another tab opens, and a
 * different device id counts as locked.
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
  const [unlockedDeviceId, setUnlockedDeviceId] = useState<number | null>(null);
  const isManualUnlocked = unlockedDeviceId === deviceId;
  const manualHintId = useId();

  // Error tiles surface first; Array#sort is stable, so the non-error order is preserved.
  const sortedMotors = [...motors].sort((a, b) => Number(b.isError) - Number(a.isError));

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">{t("DeviceDetail_Motors")}</h2>
            <span className="rounded-full bg-muted px-2 text-xs">{motors.length}</span>
          </div>
          <p className="text-xs text-muted-foreground">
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
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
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

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border p-3">
        <label className="flex items-center gap-2 text-sm font-semibold">
          {t("MotorGrid_ManualControl")}
          <Switch
            checked={isManualUnlocked}
            onCheckedChange={(checked) => setUnlockedDeviceId(checked ? deviceId : null)}
            aria-label={t("MotorGrid_ManualControl")}
            aria-describedby={manualHintId}
          />
        </label>
        <p id={manualHintId} className="text-xs text-muted-foreground">
          {isManualUnlocked
            ? t("MotorGrid_ManualControlUnlockedHint")
            : t("MotorGrid_ManualControlLockedHint")}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {sortedMotors.map((motor) => (
          <MotorTile
            key={motor.id}
            motor={motor}
            deviceId={deviceId}
            isUnlocked={isManualUnlocked}
          />
        ))}
      </div>
    </div>
  );
}

function MotorTile({
  motor,
  deviceId,
  isUnlocked,
}: {
  motor: MotorDto;
  deviceId: number;
  isUnlocked: boolean;
}) {
  const { t } = useTranslation();
  const moveMotor = useDeviceDetailStore((state) => state.moveMotor);

  // `Slider_PointerCaptureLost`'s commit pattern: dragging or arrow keys only preview the angle
  // locally; a pointer release or Enter sends it. The preview resets once the store's
  // `anglePosition` moves (this tile's own optimistic commit or a poll tick), and on blur so an
  // unsent angle never lingers on screen as if it were the motor's position.
  const [dragAngle, setDragAngle] = useState<number | null>(null);
  useEffect(() => setDragAngle(null), [motor.anglePosition]);
  const sliderAngle = dragAngle ?? motor.anglePosition;
  const commit = (angle: number) => void moveMotor(deviceId, motor.id, angleToRaw(motor, angle));

  return (
    <div className="flex overflow-hidden rounded-md border border-border">
      <span
        className="w-[3px]"
        style={{ backgroundColor: motorErrorBrush(motor.isError) }}
        aria-hidden="true"
      />
      <div className="flex-1 space-y-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1">
            <span aria-hidden="true" className="text-muted-foreground">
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
                : "border border-border text-muted-foreground",
            )}
            style={motor.isError ? { backgroundColor: motorErrorBrush(true) } : undefined}
          >
            {motor.isError && <AlertTriangle size={12} aria-hidden="true" />}
            {motor.isError ? t("DeviceCard_Status_Error") : t("DeviceDetail_ErrorNormal")}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">{motor.motorType}</p>
        {motor.isError && (
          <p className="text-xs font-medium">
            {t("MotorGrid_Cause", {
              cause: t(MOTOR_STATUS_KEY[motor.status] ?? "MotorStatus_Unknown"),
            })}
          </p>
        )}
        <div>
          {/* `leading-none` keeps this row at the label's 16px, so the larger value does not grow the tile. */}
          <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span>{t("MotorGrid_Position")}</span>
            <span className="text-sm font-semibold leading-none tabular-nums text-foreground">
              {motor.positionDisplay}
            </span>
          </div>
          <input
            type="range"
            aria-label={t("MotorGrid_PositionLabel", { motor: motor.displayId })}
            min={motor.minAngle}
            max={motor.maxAngle}
            value={sliderAngle}
            disabled={!isUnlocked}
            onChange={(event) => setDragAngle(Number(event.target.value))}
            onPointerUp={(event) => {
              if (isUnlocked) commit(Number((event.target as HTMLInputElement).value));
            }}
            onKeyDown={(event) => {
              if (isUnlocked && event.key === "Enter" && !event.repeat) {
                event.preventDefault();
                commit(Number(event.currentTarget.value));
              }
            }}
            onBlur={() => setDragAngle(null)}
            className="w-full"
          />
        </div>
      </div>
    </div>
  );
}
