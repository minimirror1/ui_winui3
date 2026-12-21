import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListEmpty } from "@/components/ListEmpty";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { savedDevicesOpenFile } from "@/ipc/savedDevices";
import { cn } from "@/lib/cn";
import { DEVICE_ID_MAX, DEVICE_ID_MIN, isUnicastDeviceId } from "@/lib/deviceId";
import {
  EMPTY_NAME_PARTS,
  joinNameParts,
  missingNameParts,
  prefillNameParts,
  sanitizeNamePart,
  type DeviceNameParts,
} from "@/lib/savedDeviceNameFormat";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import type { SavedDeviceDto } from "@/ipc/SavedDeviceDto";

export interface SavedDevicesEditorProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * One editor row. The name lives as its three rule parts (`lib/savedDeviceNameFormat.ts`) and is
 * joined back into the single DTO `name` only on save. `legacyName` is the stored/scanned name the
 * parts were guessed from when it did not follow the rule — fixed at seed time so it never makes
 * the draft look edited.
 */
interface DraftRow extends DeviceNameParts {
  id: number;
  note: string | null;
  legacyName: string | null;
}

const NAME_FIELDS = [
  { key: "objet", label: "SavedDevices_Col_Objet", placeholder: "SavedDevices_Placeholder_Objet" },
  { key: "number", label: "SavedDevices_Col_Number", placeholder: "SavedDevices_Placeholder_Number" },
  { key: "location", label: "SavedDevices_Col_Location", placeholder: "SavedDevices_Placeholder_Location" },
] as const satisfies readonly { key: keyof DeviceNameParts; label: string; placeholder: string }[];

interface DraftValidation {
  duplicateIds: number[];
  outOfRangeIds: number[];
  /** 1-based row numbers with at least one empty name field. */
  incompleteRows: number[];
}

/** Client-side mirror of `acc_core::saved_devices::validate` (§2.2) — the Rust side re-checks regardless. */
function validateDraft(rows: DraftRow[]): DraftValidation {
  const counts = new Map<number, number>();
  for (const row of rows) {
    counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  }
  const duplicateIds = [...counts.entries()]
    .filter(([, count]) => count > 1)
    .map(([id]) => id);
  const outOfRangeIds = rows.map((row) => row.id).filter((id) => !isUnicastDeviceId(id));
  const incompleteRows = rows.flatMap((row, index) => (missingNameParts(row).length > 0 ? [index + 1] : []));
  return { duplicateIds, outOfRangeIds, incompleteRows };
}

function toDto(row: DraftRow): SavedDeviceDto {
  return { id: row.id, name: joinNameParts(row), note: row.note };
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

  const [rows, setRows] = useState<DraftRow[]>([]);
  const [savedSnapshot, setSavedSnapshot] = useState<DraftRow[]>([]);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  /** Last row removed from the draft, for the inline 되돌리기 — dropped on the next edit or save. */
  const [removedRow, setRemovedRow] = useState<{ row: DraftRow; index: number } | null>(null);
  /** Set by a 저장 click with empty name fields — from then on the empty fields are flagged live. */
  const [showNameErrors, setShowNameErrors] = useState(false);

  function seedRow(id: number, name: string, note: string | null): DraftRow {
    const { parts, needsReview } = prefillNameParts(name, id, t);
    return { id, ...parts, note, legacyName: needsReview ? name.trim() : null };
  }

  useEffect(() => {
    if (!open) {
      return;
    }
    const seeded = (list?.devices ?? []).map((device) => seedRow(device.id, device.name, device.note));
    setRows(seeded);
    setSavedSnapshot(seeded);
    setConfirmDiscardOpen(false);
    setRemovedRow(null);
    setShowNameErrors(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seedRow` only reads `t`; re-seeding on a language switch mid-edit would drop the draft
  }, [open, list]);

  const { duplicateIds, outOfRangeIds, incompleteRows } = validateDraft(rows);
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

  function updateRow(index: number, patch: Partial<DraftRow>) {
    setRemovedRow(null);
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  function addRow() {
    setRemovedRow(null);
    setRows((current) => [...current, { id: 1, ...EMPTY_NAME_PARTS, note: null, legacyName: null }]);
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
    setRows(order.map((id) => seedRow(id, devices[id]?.name ?? "", existingNotes.get(id) ?? null)));
  }

  async function handleSave() {
    if (incompleteRows.length > 0) {
      setShowNameErrors(true);
      return;
    }
    setRemovedRow(null);
    await saveEdited(rows.map(toDto));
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
    <Dialog open={open} onOpenChange={requestClose} size="lg">
      <DialogHeader>
        <DialogTitle>{t("SavedDevices_EditorTitle")}</DialogTitle>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <p className="text-xs text-muted-foreground">{t("SavedDevices_NameRuleHint")}</p>
        <table className="w-full table-fixed text-sm">
          <colgroup>
            <col className="w-16" />
            <col />
            <col className="w-20" />
            <col />
            <col />
            <col className="w-16" />
          </colgroup>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="pb-1">{t("SavedDevices_Col_Id")}</th>
              {NAME_FIELDS.map((field) => (
                <th key={field.key} className="pb-1">
                  {t(field.label)}
                </th>
              ))}
              <th className="pb-1">{t("SavedDevices_Col_Note")}</th>
              <th className="pb-1" />
            </tr>
          </thead>
          {rows.map((row, index) => {
            const missing = showNameErrors ? missingNameParts(row) : [];
            const complete = missingNameParts(row).length === 0;
            return (
              // One <tbody> per draft row: the inputs line plus its preview / hint line.
              <tbody key={index} data-testid="saved-device-row">
                <tr>
                  <td className="pr-2 pt-2">
                    <Input
                      className="w-full min-w-0"
                      type="number"
                      min={DEVICE_ID_MIN}
                      max={DEVICE_ID_MAX}
                      aria-label={t("SavedDevices_RowField", { row: index + 1, field: t("SavedDevices_Col_Id") })}
                      value={row.id}
                      onChange={(event) => updateRow(index, { id: Number(event.target.value) })}
                    />
                  </td>
                  {NAME_FIELDS.map((field) => (
                    <td key={field.key} className="pr-2 pt-2">
                      <Input
                        aria-label={t("SavedDevices_RowField", { row: index + 1, field: t(field.label) })}
                        aria-invalid={missing.includes(field.key) || undefined}
                        className={cn("w-full min-w-0", missing.includes(field.key) && "border-[var(--danger)]")}
                        value={row[field.key]}
                        placeholder={t(field.placeholder)}
                        onChange={(event) => updateRow(index, { [field.key]: sanitizeNamePart(event.target.value) })}
                      />
                    </td>
                  ))}
                  <td className="pr-2 pt-2">
                    <Input
                      className="w-full min-w-0"
                      aria-label={t("SavedDevices_RowField", { row: index + 1, field: t("SavedDevices_Col_Note") })}
                      value={row.note ?? ""}
                      onChange={(event) => updateRow(index, { note: event.target.value || null })}
                    />
                  </td>
                  <td className="pt-2">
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
                {(complete || row.legacyName) && (
                  <tr>
                    <td />
                    <td colSpan={5} className="break-words pt-0.5 text-xs text-muted-foreground">
                      {complete && (
                        <span data-testid="saved-device-name-preview">
                          {t("SavedDevices_NamePreview", { name: joinNameParts(row) })}
                        </span>
                      )}
                      {complete && row.legacyName && " · "}
                      {row.legacyName && (
                        <span className="text-[var(--conn-caution-fg)]">
                          {t("SavedDevices_LegacyNameHint", { name: row.legacyName })}
                        </span>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>

        {removedRow && (
          <div role="status" className="flex items-center gap-2 text-sm">
            <span>{t("SavedDevices_RowRemoved", { row: removedRow.index + 1 })}</span>
            <Button variant="outline" size="sm" onClick={undoRemoveRow}>
              {t("SavedDevices_Undo")}
            </Button>
          </div>
        )}

        {rows.length === 0 && <ListEmpty label={t("SavedDevices_Empty")} />}

        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={addRow}>
            {t("SavedDevices_AddRow")}
          </Button>
          <Button variant="outline" size="sm" onClick={fillFromScan}>
            {t("SavedDevices_FillFromScan")}
          </Button>
        </div>

        {duplicateIds.length > 0 && (
          <p className="text-sm text-[var(--danger)]">
            {t("SavedDevices_Invalid_DuplicateId", { ids: duplicateIds.join(", ") })}
          </p>
        )}
        {outOfRangeIds.length > 0 && (
          <p className="text-sm text-[var(--danger)]">{t("DeviceId_Invalid_Range")}</p>
        )}
        {showNameErrors && incompleteRows.length > 0 && (
          <p role="alert" className="text-sm text-[var(--danger)]">
            {t("SavedDevices_Invalid_EmptyNameParts", { rows: incompleteRows.join(", ") })}
          </p>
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
