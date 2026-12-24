import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DEVICE_REBOOT_ACCEPTED_EVENT } from "@/ipc/events";
import { intToPaddedId } from "@/lib/format";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { MCU_REBOOT_LINKS } from "@/manual/troubleshootingLinks";
import { useDeviceDetailStore } from "@/stores/deviceDetailStore";
import { DetailMessageText } from "../DetailMessageText";

/**
 * MCU 재부팅 (CMD_REBOOT `0x08`) — restarts the device's own controller board. Kept in a box of its
 * own, away from the power buttons: the relay is not touched, and "전원 재부팅" is a different command.
 *
 * Two steps before anything is sent: the tab's slide unlock, then the confirmation dialog. Rust
 * checks the unlock again and closes it as it sends, so one unlock is one reboot.
 */
export function McuRebootPanel({ deviceId }: { deviceId: number }) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const isRelayUnlocked = useDeviceDetailStore((state) => state.isRelayUnlocked);
  const secondsRemaining = useDeviceDetailStore((state) => state.relayAutoLockSecondsRemaining);
  const reboot = useDeviceDetailStore((state) => state.mcuReboot);
  const running = reboot !== null && reboot.step !== "done";

  useTauriEvent<number>(DEVICE_REBOOT_ACCEPTED_EVENT, (acceptedId) => {
    if (acceptedId === deviceId) {
      useDeviceDetailStore.getState().mcuRebootAccepted();
    }
  });

  const handleConfirm = () => {
    setConfirming(false);
    void useDeviceDetailStore.getState().rebootMcu(deviceId);
  };

  return (
    <section
      aria-labelledby="mcu-reboot-title"
      className="space-y-3 rounded-lg border border-border p-3"
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h3 id="mcu-reboot-title" className="text-sm font-semibold">
            {t("DeviceDetail_McuReboot_Title")}
          </h3>
          <p className="text-xs text-muted-foreground">{t("DeviceDetail_McuReboot_Description")}</p>
        </div>
        <Button
          variant="outline"
          className="shrink-0"
          icon={<RotateCcw size={14} aria-hidden="true" />}
          pending={running}
          disabled={!isRelayUnlocked && !running}
          onClick={() => setConfirming(true)}
        >
          {t("DeviceDetail_McuReboot_Button")}
        </Button>
      </div>

      {reboot && reboot.step !== "done" && (
        <p className="text-sm text-muted-foreground" role="status">
          {t(`DeviceDetail_McuReboot_${reboot.step}`)}
        </p>
      )}
      {reboot?.step === "done" && reboot.outcome === "returned" && (
        <p className="text-sm text-[var(--conn-success)]" role="status">
          {t("DeviceDetail_McuReboot_returned")}
        </p>
      )}
      {reboot?.step === "done" && reboot.outcome !== "returned" && (
        <p className="text-sm text-[var(--conn-critical)]" role="alert">
          <DetailMessageText
            message={{
              key: `DeviceDetail_McuReboot_${reboot.outcome}`,
              // For these two the detail only repeats, in English, what the sentence says.
              detail:
                reboot.outcome === "locked" || reboot.outcome === "unsupported"
                  ? undefined
                  : reboot.detail,
            }}
          />{" "}
          <TroubleshootLink link={MCU_REBOOT_LINKS[reboot.outcome]} />
        </p>
      )}

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogHeader>
          <DialogTitle>
            {t("DeviceDetail_McuReboot_ConfirmTitle", { id: intToPaddedId(deviceId) })}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-2 text-sm">
          <p>{t("DeviceDetail_McuReboot_ConfirmBody")}</p>
          <p>{t("DeviceDetail_McuReboot_ConfirmRelay")}</p>
          <p className="text-xs text-muted-foreground">
            {isRelayUnlocked
              ? t("DeviceDetail_AutoLockSec").replace("{0}", String(secondsRemaining))
              : t("DeviceDetail_McuReboot_Relocked")}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(false)}>
            {t("Common_Cancel")}
          </Button>
          <Button variant="danger" disabled={!isRelayUnlocked} onClick={handleConfirm}>
            {t("DeviceDetail_McuReboot_Button")}
          </Button>
        </DialogFooter>
      </Dialog>
    </section>
  );
}
