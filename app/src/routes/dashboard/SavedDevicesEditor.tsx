import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { savedDevicesOpenFile } from "@/ipc/savedDevices";
import { DEVICE_ID_MAX, DEVICE_ID_MIN, isUnicastDeviceId } from "@/lib/deviceId";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

export interface SavedDevicesEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface DraftValidation {
  duplicateIds: number[];
  outOfRangeIds: number[];
}

/** Client-side mirror of `acc_core::saved_devices::validate` (§2.2) — the Rust side re-checks regardless. */
function validateDraft(rows: SavedDeviceDto[]): DraftValidation {
  const counts = new Map<number, number>();
  for (const row of rows) {
    counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }
  const duplicateIds = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  const outOfRangeIds = rows.map((row) => row.id).filter((id) => !isUnicastDeviceId(id));
  return { duplicateIds, outOfRangeIds };
}

/**
 * In-app editor for `saved-devices.json` (`docs/scan-saved-devices-plan.md` §4.4). The raw file is
 * never hand-edited by the UI — this dialog is the only writer besides `saveFromScan`. The draft
 * is local `useState`, re-seeded from the store every time the dialog opens.
 */
export function SavedDevicesEditor({ open, onOpenChange }: SavedDevicesEditorProps) {
  const { t } = useTranslation();
  const list = useSavedDevicesStore((state) => state.list);
  const saveEdited = useSavedDevicesStore((state) => state.saveEdited);
  const clear = useSavedDevicesStore((state) => state.clear);
  const devices = useDeviceStore((state) => state.devices);
  const order = useDeviceStore((state) => state.order);

  const [rows, setRows] = useState<SavedDeviceDto[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<SavedDeviceDto[]>([]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  /** Last row removed from the draft, for the inline 되돌리기 — dropped on the next edit or save. */
  const [removedRow, setRemovedRow] = useState<{ row: SavedDeviceDto; index: number } | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const seeded = (list?.devices ?? []).map((device) => ({ ...device }));
    setRows(seeded);
    setSavedSnapshot(seeded);
    setConfirmDiscardOpen(false);
    setRemovedRow(null);
  }, [open, list]);

  const { duplicateIds, outOfRangeIds } = validateDraft(rows);
  const isValid = duplicateIds.length === 0 && outOfRangeIds.length === 0;
  const hasUnsavedChanges = JSON.stringify(rows) !== JSON.stringify(savedSnapshot);

  /** Esc / overlay click / 닫기 all funnel here — only one of the two dialog "views" below is ever open. */
  function requestClose() {
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onOpenChange(false);
  }

  function handleDiscard() {
    setConfirmDiscardOpen(false);
    onOpenChange(false);
  }

  function updateRow(index: number, patch: Partial<SavedDeviceDto>) {
    setRemovedRow(null);
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setRemovedRow(null);
    setRows((current) => [...current, { id: 1, name: "", note: null }]);
  }

  function removeRow(index: number) {
    setRemovedRow({ row: rows[index], index });
    setRows((current) => current.filter((_, i) => i !== index));
  }

  function undoRemoveRow() {
    if (!removedRow) {
      return;
    }
    const { row, index } = removedRow;
    setRemovedRow(null);
    setRows((current) => [...current.slice(0, index), row, ...current.slice(index)]);
  }

  function fillFromScan() {
    setRemovedRow(null);
    const existingNotes = new Map(rows.map((row) => [row.id, row.note]));
    setRows(
      order.map((id) => ({
        id,
        name: devices[id]?.name || t("Device_DefaultName", { id }),
        note: existingNotes.get(id) ?? null,
      })),
    );
  }

  async function handleSave() {
    setRemovedRow(null);
    await saveEdited(rows);
    onOpenChange(false);
  }

  /**
   * One click, no confirm: the store's success toast carries 되돌리기 (recoverable action → Undo,
   * ux-research-2026-11-30 §3/§5). The dialog closes on success so that toast is reachable by
   * keyboard — the dialog's focus trap would otherwise keep Tab away from it.
   */
  async function handleClear() {
    const { ok } = await clear();
    if (ok) {
      onOpenChange(false);
    }
  }

  if (confirmDiscardOpen) {
    return (
      <Dialog open={open} onOpenChange={requestClose}>
        <DialogHeader>
          <DialogTitle>{t("SavedDevices_UnsavedChangesTitle")}</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={requestClose}>
            {t("SavedDevices_KeepEditingButton")}
          </Button>
          <Button variant="danger" onClick={handleDiscard}>
            {t("SavedDevices_DiscardButton")}
          </Button>
        </DialogFooter>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={requestClose} size="md">
      <DialogHeader>
        <DialogTitle>{t("SavedDevices_EditorTitle")}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[hsl(var(--muted-foreground))]">
              <th className="w-16 pb-1">{t("SavedDevices_Col_Id")}</th>
              <th className="pb-1">{t("SavedDevices_Col_Name")}</th>
              <th className="pb-1">{t("SavedDevices_Col_Note")}</th>
              <th className="w-10 pb-1" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} data-testid="saved-device-row">
                <td className="pb-2 pr-2">
                  <Input
                    type="number"
                    min={DEVICE_ID_MIN}
                    max={DEVICE_ID_MAX}
                    aria-label={t("SavedDevices_RowField", { row: index + 1, field: t("SavedDevices_Col_Id") })}
                    value={row.id}
                    onChange={(event) => updateRow(index, { id: Number(event.target.value) })}
                  />
                </td>
                <td className="pb-2 pr-2">
                  <Input
                    aria-label={t("SavedDevices_RowField", { row: index + 1, field: t("SavedDevices_Col_Name") })}
                    value={row.name}
                    placeholder={t("Device_DefaultName", { id: row.id })}
                    onChange={(event) => updateRow(index, { name: event.target.value })}
                  />
                </td>
                <td className="pb-2 pr-2">
                  <Input
                    aria-label={t("SavedDevices_RowField", { row: index + 1, field: t("SavedDevices_Col_Note") })}
                    value={row.note ?? ""}
                    onChange={(event) => updateRow(index, { note: event.target.value || null })}
                  />
                </td>
                <td className="pb-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="whitespace-nowrap"
                    onClick={() => removeRow(index)}
                  >
                    {t("SavedDevices_RemoveRow")}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {removedRow && (
          <div role="status" className="flex items-center gap-2 text-sm">
            <span>{t("SavedDevices_RowRemoved", { row: removedRow.index + 1 })}</span>
            <Button variant="outline" size="sm" onClick={undoRemoveRow}>
              {t("SavedDevices_Undo")}
            </Button>
          </div>
        )}

        {rows.length === 0 && (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("SavedDevices_Empty")}</p>
        )}

        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={addRow}>
            {t("SavedDevices_AddRow")}
          </Button>
          <Button variant="outline" size="sm" onClick={fillFromScan}>
            {t("SavedDevices_FillFromScan")}
          </Button>
        </div>

        {duplicateIds.length > 0 && (
          <p className="text-xs text-[var(--danger)]">
            {t("SavedDevices_Invalid_DuplicateId", { ids: duplicateIds.join(", ") })}
          </p>
        )}
        {outOfRangeIds.length > 0 && (
          <p className="text-xs text-[var(--danger)]">{t("DeviceId_Invalid_Range")}</p>
        )}
      </DialogBody>

      <DialogFooter>
        <Button variant="danger" className="mr-auto" onClick={() => void handleClear()}>
          {t("SavedDevices_Delete")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void savedDevicesOpenFile().catch(() => {
              // `ipc/invoke.ts` already toasted this — just keep the click handler from
              // becoming an unhandled rejection.
            })
          }
        >
          {t("SavedDevices_OpenFile")}
        </Button>
        <Button variant="outline" onClick={requestClose}>
          {t("ScanDialog_Close")}
        </Button>
        <Button disabled={!isValid} onClick={() => void handleSave()}>
          {t("SavedDevices_Save")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
