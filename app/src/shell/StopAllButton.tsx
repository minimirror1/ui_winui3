import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { troubleshootToastAction } from "@/components/troubleshootToastAction";
import { intToPaddedId } from "@/lib/format";
import { STOP_ALL_FAILURE_LINK } from "@/manual/troubleshootingLinks";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useToastStore } from "@/stores/toastStore";
import { isFormControl } from "./isFormControl";

/**
 * 전체 정지 — the status bar's danger "stop all" button: a confirm dialog (openable by click or
 * the global Escape shortcut) that calls `deviceStore.stopAll()` once and reports the result as a
 * single summary toast. Mounted once from `TitleBar`'s operator status bar. The labels name the scope
 * — the count of `deviceStore.order`, the exact list `stopAll()` iterates — and fall back to the
 * generic 「전체 정지」 when that list is empty.
 *
 * With no serial connection or no device on the grid there is nothing to stop: the button is
 * disabled with a 「연결된 장치가 없습니다」 title and the Escape shortcut does nothing. A press while a
 * stop-all is already running toasts nothing, and a run that stopped no device never toasts success.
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
  const count = useDeviceStore((state) => state.order.length);
  const connected = useConnectionStore((state) => state.status.connected);
  const available = connected && count > 0;
  const label = count > 0 ? t("StopAll_ButtonCount", { count }) : t("StopAll_Button");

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
      if (!useConnectionStore.getState().status.connected || useDeviceStore.getState().order.length === 0) {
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
      const result = await useDeviceStore.getState().stopAll();
      if (!result) {
        return;
      }
      const { succeeded, failedIds } = result;
      const show = useToastStore.getState().show;
      if (failedIds.length > 0) {
        show(
          t("StopAll_ToastFailure", {
            succeeded,
            failed: failedIds.length,
            ids: failedIds.map(intToPaddedId).join(", "),
          }),
          { variant: "error", action: troubleshootToastAction(STOP_ALL_FAILURE_LINK) },
        );
      } else if (succeeded > 0) {
        show(t("StopAll_ToastSuccess", { succeeded }), { variant: "success" });
      }
    } finally {
      setPending(false);
      setOpen(false);
    }
  };

  return (
    <>
      {/* Below `xl` (the 960–1279px window range) the label collapses to a filled stop square + the count, so the
          longest en/zh labels never truncate next to the status pill (t19-c11b); the full label stays in
          `aria-label` and the tooltip. The key cap only shows from `lg` up, where there is room. */}
      <Button
        variant="danger"
        size="sm"
        className="shrink-0 gap-1.5"
        aria-keyshortcuts="Escape"
        aria-label={label}
        disabled={pending || !available}
        title={available ? label : t("StopAll_Unavailable")}
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true" data-testid="stop-all-compact" className="inline-flex items-center gap-1 tabular-nums xl:hidden">
          <Square size={10} fill="currentColor" />
          {count > 0 && count}
        </span>
        <span aria-hidden="true" data-testid="stop-all-full" className="hidden whitespace-nowrap xl:inline">
          {label}
        </span>
        {/* Wrapper owns the visibility: a `hidden` passed to Kbd would lose to its base
            `inline-flex` because `cn` does not merge conflicting utilities. */}
        <span aria-hidden="true" className="hidden shrink-0 lg:inline-flex">
          <Kbd tone="inherit">Esc</Kbd>
        </span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader>
          <DialogTitle>{t("StopAll_ConfirmTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm text-muted-foreground">
            {count > 0 ? t("StopAll_ConfirmBodyCount", { count }) : t("StopAll_ConfirmBody")}
          </p>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => setOpen(false)}>
            {t("StopAll_CancelButton")}
          </Button>
          <Button variant="danger" disabled={pending || !available} onClick={() => void handleConfirm()}>
            {count > 0 ? t("StopAll_ButtonCount", { count }) : t("StopAll_ConfirmButton")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
