import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import type { DateOverrideSnapshot, DateOverrideToast } from "@/ipc/dateOverride";
import { DATE_OVERRIDE_STATE_EVENT, DATE_OVERRIDE_TOAST_EVENT } from "@/ipc/events";
import { useTauriEvent } from "@/lib/useTauriEvent";
import { useDateOverrideStore } from "@/stores/dateOverride";
import { useToastStore } from "@/stores/toastStore";
import { dateOverrideToastMessage, dateOverrideToastTarget } from "./dateOverrideToast";
import { requestNavigation } from "./navigationRequest";

/**
 * Keeps `dateOverrideStore` in step with the Rust worker and says what the worker did by itself — overrides restored or
 * applied at startup above all. Called once from `AppShell`, so it works on every shell route.
 */
export function useDateOverrideEvents() {
  const { t } = useTranslation();

  useEffect(() => {
    void useDateOverrideStore.getState().load();
  }, []);

  useTauriEvent<DateOverrideSnapshot>(DATE_OVERRIDE_STATE_EVENT, (snapshot) => {
    useDateOverrideStore.getState().applySnapshot(snapshot);
  });

  useTauriEvent<DateOverrideToast>(DATE_OVERRIDE_TOAST_EVENT, (toast) => {
    const { snapshot } = useDateOverrideStore.getState();
    useToastStore.getState().show(dateOverrideToastMessage(toast, snapshot, t), {
      variant: toast.variant,
      // What happened while nobody was looking stays until somebody has, unless all of it went well.
      persistent: toast.variant !== "success",
      action: {
        label: t("DateOverride_Toast_Action_Details"),
        onClick: () => requestNavigation(dateOverrideToastTarget(toast)),
      },
    });
  });
}
