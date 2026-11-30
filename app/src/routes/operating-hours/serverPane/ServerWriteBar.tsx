import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import { useOperatingHoursStore } from "@/stores/operatingHoursStore";
import { OPS_ACTION_BAR } from "../dayMeta";

/**
 * The write bar: held to the bottom of the view while the rows scroll under it, so the save is always in reach.
 * `pushBlockedBy` is the id of what keeps "서버로 전송" off for a row's values, if anything does.
 */
export function ServerWriteBar({ isDirty, pushBlockedBy }: { isDirty: boolean; pushBlockedBy: string | undefined }) {
  const { t } = useTranslation();
  const pushing = useOperatingHoursStore((state) => state.pushing);
  const pushToServer = useOperatingHoursStore((state) => state.pushToServer);
  // Set only by a successful push (or the load clears it), so a new value is a save that just landed.
  const serverSavedAt = useOperatingHoursStore((state) => state.serverSavedAt);
  const pushSucceeded = useTransientSuccess(serverSavedAt);

  return (
    <div className={OPS_ACTION_BAR}>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        <p
          className={cn(
            "text-xs",
            isDirty ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {t("OperatingHours_Server_SaveHint")}
        </p>
        <Button
          size="sm"
          disabled={pushing || pushBlockedBy !== undefined}
          aria-describedby={pushBlockedBy}
          onClick={() => void pushToServer()}
          className="shrink-0"
          pending={pushing}
          succeeded={pushSucceeded}
          icon={<Upload size={13} aria-hidden="true" />}
        >
          {t("OperatingHours_Server_PushButton")}
        </Button>
      </div>
    </div>
  );
}
