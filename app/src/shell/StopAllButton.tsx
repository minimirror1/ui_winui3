import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { intToPaddedId } from "@/lib/format";
import { useDeviceStore } from "@/stores/deviceStore";
import { useToastStore } from "@/stores/toastStore";
import { isFormControl } from "./isFormControl";

/**
 * 전체 정지 — the status bar's danger "stop all" button: a confirm dialog (openable by click or
 * the global Escape shortcut) that calls `deviceStore.stopAll()` once and reports the result as a
 * single summary toast. Mounted once from `TitleBar`'s operator status bar.
 *
 * The Escape shortcut is deliberately narrow: it stays out of the way while the user is typing
 * (focus or the event target is a form control — Escape there means "cancel this edit", not
 * "stop every device") and ignores any Ctrl/Alt/Meta/Shift+Escape chord (the OS and browser own
 * those, e.g. Ctrl+Shift+Esc).
 *
 * The Escape listener below is registered at mount (before any dialog exists), while `Dialog`
 * registers its own `document` keydown listener only once it opens — so for the same Escape
 * keydown, this listener always runs first. That ordering is what makes the modal-dialog check
 * load-bearing: while a modal dialog (this one or another, e.g. `ScanDialog`) is already in the DOM,
 * Escape here is a no-op and the open dialog's own listener closes it, instead of this listener
 * reopening a second one on the very keystroke that closed it. Non-modal popups (the connection
 * popover) don't block it: they answer Escape first and `preventDefault` it, so the next Escape
 * still reaches stop-all.
 */
export function StopAllButton() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (isFormControl(document.activeElement) || isFormControl(target)) {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      setOpen(true);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleConfirm = async () => {
    if (pending) {
      return;
    }
    setPending(true);
    try {
      const { succeeded, failedIds } = await useDeviceStore.getState().stopAll();
      const message =
        failedIds.length === 0
          ? t("StopAll_ToastSuccess", { succeeded })
          : t("StopAll_ToastFailure", {
              succeeded,
              failed: failedIds.length,
              ids: failedIds.map(intToPaddedId).join(", "),
            });
      useToastStore.getState().show(message, { variant: failedIds.length === 0 ? "success" : "error" });
    } finally {
      setPending(false);
      setOpen(false);
    }
  };

  return (
    <>
      <Button variant="danger" size="sm" disabled={pending} onClick={() => setOpen(true)}>
        {t("StopAll_Button")}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader>
          <DialogTitle>{t("StopAll_ConfirmTitle")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("StopAll_ConfirmBody")}</p>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t("StopAll_CancelButton")}
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => void handleConfirm()}>
            {t("StopAll_ConfirmButton")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
