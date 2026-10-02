import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { buildMappingEditorRows, tryBuildMappings, type MappingEditorRow } from "./mappingEditor";

export interface MappingDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function displayName(row: MappingEditorRow): string {
  return row.objectName ? `${row.objectName} (${row.objectId})` : row.objectId;
}

/**
 * Port of `BackendObjectMappingDialog` / `BackendObjectMappingEditorViewModel` — opened from
 * [`MappingList`]'s edit action. Rows are rebuilt from the store's current server objects +
 * mappings every time the dialog opens, so re-opening after the server object list changes never
 * shows stale rows; edits are local to this dialog and discarded on cancel.
 */
export function MappingDialog({ open, onOpenChange }: MappingDialogProps) {
  const { t } = useTranslation();
  const serverObjects = useBackendSettingsStore((state) => state.serverObjects);
  const deviceObjectMappings = useBackendSettingsStore((state) => state.deviceObjectMappings);
  const saveObjectMappings = useBackendSettingsStore((state) => state.saveObjectMappings);

  const [serverRows, setServerRows] = useState<MappingEditorRow[]>([]);
  const [missingRows, setMissingRows] = useState<MappingEditorRow[]>([]);
  const [validationError, setValidationError] = useState("");

  useEffect(() => {
    if (!open) {
      return;
    }
    const built = buildMappingEditorRows(serverObjects, deviceObjectMappings);
    setServerRows(built.serverRows);
    setMissingRows(built.missingRows);
    setValidationError("");
    // Rows are a one-shot snapshot taken at open time, like `new BackendObjectMappingEditorViewModel(...)`
    // in WinUI — re-running this on every store change would wipe in-progress edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const setRowText = (
    rows: MappingEditorRow[],
    setRows: (rows: MappingEditorRow[]) => void,
    index: number,
    value: string,
  ) => {
    setRows(rows.map((row, i) => (i === index ? { ...row, localObjectIdText: value } : row)));
  };

  const handleSave = () => {
    const result = tryBuildMappings([...serverRows, ...missingRows]);
    if (!result.ok) {
      setValidationError(
        result.error === "non-numeric"
          ? t("BackendMapping_Validation_NonNumeric")
          : t("BackendMapping_Validation_Duplicate"),
      );
      return;
    }
    void saveObjectMappings(result.mappings);
    onOpenChange(false);
  };

  const renderRow = (
    row: MappingEditorRow,
    index: number,
    rows: MappingEditorRow[],
    setRows: (rows: MappingEditorRow[]) => void,
  ) => (
    <div key={row.objectId} className="flex items-center justify-between gap-3">
      <span className="text-sm">{displayName(row)}</span>
      <Input
        aria-label={displayName(row)}
        className="w-24"
        value={row.localObjectIdText}
        onChange={(event) => setRowText(rows, setRows, index, event.target.value)}
      />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{t("BackendMapping_DialogTitle")}</DialogTitle>
      </DialogHeader>

      <div className="min-w-[360px] max-h-96 space-y-4 overflow-y-auto">
        {serverRows.length === 0 ? (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            {t("BackendSettings_MappingEmpty")}
          </p>
        ) : (
          <div className="space-y-2">
            {serverRows.map((row, index) => renderRow(row, index, serverRows, setServerRows))}
          </div>
        )}

        {missingRows.length > 0 && (
          <div className="space-y-2 border-t border-[hsl(var(--border))] pt-3">
            <p className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
              {t("BackendSettings_NotInServerList")}
            </p>
            {missingRows.map((row, index) => renderRow(row, index, missingRows, setMissingRows))}
          </div>
        )}

        {validationError && <p className="text-sm text-[var(--conn-critical)]">{validationError}</p>}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("BackendMapping_CancelButton")}
        </Button>
        <Button onClick={handleSave}>{t("BackendMapping_SaveButton")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
