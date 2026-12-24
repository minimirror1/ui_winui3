import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { formatByteSize } from "@/lib/format";
import type { MotionPushChoiceState } from "@/ipc/MotionPushChoiceState";
import type { PushAnswer, PushPrompt } from "@/stores/motionTransferStore";

const TITLES: Record<MotionPushChoiceState, string> = {
  resumable: "DeviceDetail_MotionChoice_resumeTitle",
  alreadyStored: "DeviceDetail_MotionChoice_storedTitle",
  otherPartial: "DeviceDetail_MotionChoice_otherTitle",
  otherPartialActive: "DeviceDetail_MotionChoice_otherTitle",
  mismatch: "DeviceDetail_MotionChoice_mismatchTitle",
  nothingHeld: "DeviceDetail_MotionChoice_nothingTitle",
};

function bodyKey(state: MotionPushChoiceState, allHeld: boolean): string {
  switch (state) {
    case "resumable":
      return allHeld ? "DeviceDetail_MotionChoice_resumeAllBody" : "DeviceDetail_MotionChoice_resumeBody";
    case "alreadyStored":
      return "DeviceDetail_MotionChoice_storedBody";
    case "otherPartial":
    case "otherPartialActive":
      return "DeviceDetail_MotionChoice_otherBody";
    case "mismatch":
      return "DeviceDetail_MotionChoice_mismatchBody";
    case "nothingHeld":
      return "DeviceDetail_MotionChoice_nothingBody";
  }
}

/**
 * Asks how to send a file when the device already holds something: part of this file, part of
 * another one, or this very file. Nothing has been sent; Escape and the backdrop mean "cancel".
 */
export function PushChoiceDialog({
  prompt,
  onAnswer,
}: {
  prompt: PushPrompt;
  onAnswer: (answer: PushAnswer) => void;
}) {
  const { t } = useTranslation();
  const defaultButtonRef = useRef<HTMLButtonElement>(null);
  const { state, heldBytes, heldTotalBytes, totalBytes } = prompt.choice;
  const otherPartial = state === "otherPartial" || state === "otherPartialActive";
  const partial = state === "resumable" || state === "mismatch" || otherPartial;
  const heldOf = otherPartial ? heldTotalBytes : totalBytes;

  return (
    <Dialog open onOpenChange={() => onAnswer("cancel")} initialFocusRef={defaultButtonRef} size="md">
      <DialogHeader>
        <DialogTitle>{t(TITLES[state])}</DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-3 text-sm">
        <p>
          {t(bodyKey(state, heldBytes === totalBytes), {
            name: prompt.name,
            remaining: formatByteSize(totalBytes - heldBytes),
          })}
        </p>
        {state === "alreadyStored" && heldBytes > 0 && <p>{t("DeviceDetail_MotionChoice_storedAlsoHeld")}</p>}
        {state === "otherPartialActive" && (
          <p className="font-medium text-[var(--conn-critical)]">{t("DeviceDetail_MotionChoice_otherActive")}</p>
        )}
        {partial && (
          <Progress
            // Rounded down: 100% only when the device really has every byte.
            value={heldOf === 0 ? 0 : Math.floor((heldBytes / heldOf) * 100)}
            label={t("DeviceDetail_MotionChoice_held", {
              held: heldBytes.toLocaleString(),
              total: heldOf.toLocaleString(),
            })}
            showValue
          />
        )}
      </DialogBody>
      <DialogFooter>
        {state === "alreadyStored" ? (
          <>
            <Button variant="outline" onClick={() => onAnswer("startOver")}>
              {t("DeviceDetail_MotionChoice_sendAgain")}
            </Button>
            <Button ref={defaultButtonRef} onClick={() => onAnswer("cancel")}>
              {t("DeviceDetail_MotionChoice_dontSend")}
            </Button>
          </>
        ) : (
          <>
            <Button
              ref={otherPartial ? defaultButtonRef : undefined}
              variant="outline"
              onClick={() => onAnswer("cancel")}
            >
              {t("DeviceDetail_MotionChoice_cancel")}
            </Button>
            {state === "resumable" ? (
              <>
                <Button variant="outline" onClick={() => onAnswer("startOver")}>
                  {t("DeviceDetail_MotionChoice_startOver")}
                </Button>
                <Button ref={defaultButtonRef} onClick={() => onAnswer("resume")}>
                  {t("DeviceDetail_MotionChoice_resume")}
                </Button>
              </>
            ) : (
              <Button
                ref={otherPartial ? undefined : defaultButtonRef}
                variant={otherPartial ? "danger" : "default"}
                onClick={() => onAnswer("startOver")}
              >
                {t(
                  otherPartial
                    ? "DeviceDetail_MotionChoice_replace"
                    : state === "nothingHeld"
                      ? "DeviceDetail_MotionChoice_startFresh"
                      : "DeviceDetail_MotionChoice_startOver",
                )}
              </Button>
            )}
          </>
        )}
      </DialogFooter>
    </Dialog>
  );
}
