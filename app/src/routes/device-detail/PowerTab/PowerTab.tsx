import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  LOCK_GLYPH,
  POWER_ERROR_GLYPH,
  POWER_RELAY_GLYPH,
  POWER_WARNING_GLYPH,
  SegoeFluentIcon,
  UNLOCK_GLYPH,
} from "@/components/SegoeFluentIcon";
import { SlideToUnlock } from "@/components/SlideToUnlock";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/cn";
import {
  boolToRelayLockBrush,
  deviceErrorEllipseBrush,
  relayLockIconBrush,
  relayLockTitleBrush,
} from "@/lib/color";
import { TONE, powerTone } from "@/lib/statusTone";
import { canSetPower, useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DetailMessageText } from "../DetailMessageText";
import { Metrics } from "./Metrics";

/**
 * `RelayAutoLockSeconds` — the countdown's full scale. Mirror of
 * `acc_protocol::relay::RELAY_AUTO_LOCK_SECONDS`, which is what actually enforces it; this copy
 * only scales the progress bar.
 */
const RELAY_AUTO_LOCK_SECONDS = 15;

/**
 * Port of the Power tab (`DeviceDetailPage.xaml:484-840`,
 * `DeviceDetailViewModel.cs:780-844`) — the relay status hero, the slide-to-unlock safety
 * control with its 15s auto re-lock, and the error-clear box.
 *
 * **안전 기능 — 회귀 금지** (`docs/migration-plan.md` R3, `docs/architecture.md` §10-4). Three
 * things keep a mis-click from cutting a live device's power, and all three must hold:
 *
 * 1. the relay is locked until a full slide gesture ([`SlideToUnlock`]),
 * 2. it re-locks itself 15s after the unlock and after every command,
 * 3. ON is offered only while unlocked *and* the relay reads OFF, and OFF only the other way
 *    round (`CanSetPowerOn`/`CanSetPowerOff` → [`canSetPower`]).
 *
 * The unlocked state the device commands actually consult lives in Rust
 * (`commands/power.rs`): these buttons being enabled is a UI convenience, not the authority.
 */
export function PowerTab({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();

  const device = useDeviceDetailStore((state) => state.device);
  const isRelayUnlocked = useDeviceDetailStore((state) => state.isRelayUnlocked);
  const secondsRemaining = useDeviceDetailStore((state) => state.relayAutoLockSecondsRemaining);
  const powerStatusMessage = useDeviceDetailStore((state) => state.powerStatusMessage);

  const hasError = device?.hasError === true;
  const powerStatus = device?.powerStatus ?? "OFF";

  // `StartRelayAutoLockTimer`'s 1s ticker (`docs/architecture.md` §9 timer 11). It only has to
  // run while unlocked: the store derives the remaining seconds from the unlock deadline, so a
  // throttled or stopped interval cannot stretch the window.
  useEffect(() => {
    if (!isRelayUnlocked) {
      return;
    }
    const id = setInterval(() => useDeviceDetailStore.getState().tickRelayAutoLock(deviceId), 1000);
    return () => clearInterval(id);
  }, [deviceId, isRelayUnlocked]);

  // `OnSelectedDeviceChanged` → `LockRelay()`: leaving the tab (or switching device) re-locks
  // immediately instead of leaving an unlocked relay behind with no countdown on screen.
  useEffect(
    () => () => {
      void useDeviceDetailStore.getState().lockRelay(deviceId);
    },
    [deviceId],
  );

  return (
    <div className="space-y-4 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-5">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold">
          <SegoeFluentIcon glyph={POWER_RELAY_GLYPH} style={{ fontSize: 16 }} />{" "}
          {t("DeviceDetail_RelayControl")}
        </h2>
        <span
          className={cn("text-xs", !isRelayUnlocked && "text-[hsl(var(--muted-foreground))]")}
          style={isRelayUnlocked ? { color: boolToRelayLockBrush(isRelayUnlocked) } : undefined}
        >
          {isRelayUnlocked
            ? t("DeviceDetail_RelayBadgeUnlocked")
            : t("DeviceDetail_RelayBadgeLocked")}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.1fr_0.9fr]">
        {/* ── 상태 히어로 ── */}
        <div className="space-y-3.5 rounded-lg border border-[hsl(var(--border))] p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs text-[hsl(var(--muted-foreground))]">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: TONE[powerTone(powerStatus)].fill }}
              />
              {t("DeviceDetail_RelayCurrentStatus")}
            </span>
            <span className="text-xs">{t("DeviceDetail_RelayMainPower")}</span>
          </div>

          <p
            className="text-5xl font-bold leading-tight"
            style={{ color: TONE[powerTone(powerStatus)].text }}
          >
            {powerStatus}
          </p>

          <div className="grid grid-cols-2 gap-3 border-y border-[hsl(var(--border))] py-3">
            <div>
              <p className="mb-0.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                {t("DeviceDetail_RelayLoad")}
              </p>
              <p className="text-[13px]">{device?.statusMessage || "—"}</p>
            </div>
            <div>
              <p className="mb-0.5 text-[11px] font-medium text-[hsl(var(--muted-foreground))]">
                {t("DeviceDetail_RelayStatus")}
              </p>
              <p className="text-[13px]" style={{ color: TONE[powerTone(powerStatus)].text }}>
                {powerStatus}
              </p>
            </div>
          </div>

          <Metrics />
        </div>

        {/* ── 안전 제어 ── */}
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-9 w-9 items-center justify-center rounded-lg border bg-[var(--relay-icon-bg)]"
              style={{
                borderColor: boolToRelayLockBrush(isRelayUnlocked),
                color: relayLockIconBrush(isRelayUnlocked),
              }}
            >
              <SegoeFluentIcon glyph={isRelayUnlocked ? UNLOCK_GLYPH : LOCK_GLYPH} />
            </div>
            <div>
              <p
                className="text-sm font-semibold"
                style={{ color: relayLockTitleBrush(isRelayUnlocked) }}
              >
                {isRelayUnlocked
                  ? t("DeviceDetail_RelayUnlocked")
                  : t("DeviceDetail_RelaySafeLock")}
              </p>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {isRelayUnlocked
                  ? t("DeviceDetail_RelayUnlockedDetail")
                  : t("DeviceDetail_RelayLockedDetail")}
              </p>
            </div>
          </div>

          <SlideToUnlock
            isUnlocked={isRelayUnlocked}
            onUnlock={() => void useDeviceDetailStore.getState().unlockRelay(deviceId)}
            lockedHint={t("DeviceDetail_RelaySlideHint")}
            unlockedHint={t("DeviceDetail_RelayUnlocked")}
          />

          {isRelayUnlocked && (
            <div className="space-y-1.5">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {t("DeviceDetail_AutoLockSec").replace("{0}", String(secondsRemaining))}
              </p>
              <Progress
                value={(secondsRemaining / RELAY_AUTO_LOCK_SECONDS) * 100}
                className="h-1"
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="outline"
              className="relay-power-off-btn"
              disabled={!canSetPower(isRelayUnlocked, device, "Off")}
              onClick={() => void useDeviceDetailStore.getState().setPower(deviceId, "Off")}
              style={{
                backgroundColor: "var(--relay-power-off-bg)",
                color: "var(--relay-power-off-fg)",
                borderColor: "var(--relay-power-off-border)",
              }}
            >
              {t("DeviceDetail_RelayPowerOff")}
            </Button>
            <Button
              variant="outline"
              className="relay-power-on-btn"
              disabled={!canSetPower(isRelayUnlocked, device, "On")}
              onClick={() => void useDeviceDetailStore.getState().setPower(deviceId, "On")}
              style={{
                backgroundColor: "var(--relay-power-on-bg)",
                color: "var(--relay-power-on-fg)",
                borderColor: "var(--relay-power-on-border)",
              }}
            >
              {t("DeviceDetail_RelayPowerOn")}
            </Button>
          </div>

          {powerStatusMessage && (
            <p className="text-xs text-[var(--conn-critical)]" role="alert">
              <DetailMessageText message={powerStatusMessage} />
            </p>
          )}

          {/* ── 에러 상태 박스 ── */}
          <div className="flex items-center gap-2.5 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))] p-3">
            <span
              aria-hidden="true"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] text-white"
              style={{ backgroundColor: deviceErrorEllipseBrush(hasError) }}
            >
              <SegoeFluentIcon glyph={POWER_ERROR_GLYPH} style={{ fontSize: 13 }} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {t("DeviceDetail_ErrorStatus")}
              </p>
              <p className="text-sm font-semibold">
                {hasError ? t("DeviceDetail_ErrorDetected") : t("DeviceDetail_ErrorNormal")}
              </p>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">
                {hasError
                  ? t("DeviceDetail_ErrorDetectedDetail")
                  : t("DeviceDetail_ErrorNormalDetail")}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={!hasError}
              onClick={() => void useDeviceDetailStore.getState().clearDeviceError(deviceId)}
            >
              {t("DeviceDetail_ErrorClear")}
            </Button>
          </div>

          <p className="rounded-lg border border-[var(--conn-caution-fg)] bg-[var(--conn-caution-bg)] p-3 text-xs">
            <SegoeFluentIcon glyph={POWER_WARNING_GLYPH} style={{ fontSize: 14 }} />{" "}
            {t("DeviceDetail_RelayWarning")}
          </p>
        </div>
      </div>
    </div>
  );
}
