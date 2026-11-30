import { useTranslation } from "react-i18next";
import { ChevronDown, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useOperatingHoursStore, type OpsServerEditLock } from "@/stores/operatingHoursStore";
import { ApplyToDaysForm, type ApplyToDaysPrefill } from "../ApplyToDaysForm";
import { EDIT_LOCK_KEY } from "./model";

interface BulkEditSectionProps {
  /** Edited days (valid values only). */
  dirtyCount: number;
  /** Time fields holding text that is not a time — counted beside the edits, never as "수정 없음". */
  badFieldCount: number;
  editLock: OpsServerEditLock | null;
  editLockId: string;
  bulkOpen: boolean;
  onBulkOpenChange: (next: boolean) => void;
  bulkPanelId: string;
  prefill: ApplyToDaysPrefill | undefined;
}

/**
 * The edit toolbar: how many days are edited, the two ways back, why the rows are held still (when they are), and
 * the "여러 요일 한 번에" panel under it, above the table it writes to.
 */
export function BulkEditSection({
  dirtyCount,
  badFieldCount,
  editLock,
  editLockId,
  bulkOpen,
  onBulkOpenChange,
  bulkPanelId,
  prefill,
}: BulkEditSectionProps) {
  const { t } = useTranslation();
  const canUndo = useOperatingHoursStore((state) => state.serverEditHistory.length > 0);
  const undoServerEdit = useOperatingHoursStore((state) => state.undoServerEdit);
  const discardServerEdits = useOperatingHoursStore((state) => state.discardServerEdits);

  const editLockedBy = editLock ? editLockId : undefined;
  const isDirty = dirtyCount > 0;
  const statusParts = [
    isDirty && t("OperatingHours_Dirty_Count", { count: dirtyCount }),
    badFieldCount > 0 && t("OperatingHours_Dirty_Invalid", { count: badFieldCount }),
  ].filter(Boolean);

  return (
    <div className="space-y-2">
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 whitespace-nowrap text-xs",
            statusParts.length > 0 ? "font-medium text-foreground" : "text-muted-foreground",
          )}
        >
          {isDirty && <span aria-hidden="true" className="size-2 rounded-full bg-primary" />}
          {statusParts.length > 0 ? statusParts.join(" · ") : t("OperatingHours_Dirty_None")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={!canUndo || editLock !== null}
          aria-describedby={editLockedBy}
          aria-keyshortcuts="Control+Z"
          onClick={undoServerEdit}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <Undo2 size={13} aria-hidden="true" />
            {t("OperatingHours_Undo")}
          </span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={!isDirty || editLock !== null}
          aria-describedby={editLockedBy}
          onClick={discardServerEdits}
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <RotateCcw size={13} aria-hidden="true" />
            {t("OperatingHours_DiscardAll")}
          </span>
        </Button>
        {editLock && (
          <p id={editLockId} className="text-xs text-muted-foreground">
            {t(EDIT_LOCK_KEY[editLock])}
          </p>
        )}
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={bulkOpen}
          aria-controls={bulkPanelId}
          onClick={() => onBulkOpenChange(!bulkOpen)}
          className="ml-auto"
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            {t("OperatingHours_Bulk_Toggle")}
            <ChevronDown size={13} aria-hidden="true" className={cn("transition-transform", bulkOpen && "rotate-180")} />
          </span>
        </Button>
      </div>
      {/* Folded is hidden, not unmounted: a half-entered time is still there when the panel opens again. */}
      <div id={bulkPanelId} hidden={!bulkOpen}>
        <ApplyToDaysForm
          lockReason={editLock ? { id: editLockId, text: t(EDIT_LOCK_KEY[editLock]) } : undefined}
          prefill={prefill}
        />
      </div>
    </div>
  );
}
