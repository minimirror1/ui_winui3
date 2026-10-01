import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Field } from "../Field";
import { OPERATION_STATUS_OPTIONS, type RegistrationFormState } from "./types";

export interface ObjectStepProps {
  state: RegistrationFormState;
  patch: (partial: Partial<RegistrationFormState>) => void;
}

/** Step 3 — `BackendRegistrationDialog.xaml`'s Object page. */
export function ObjectStep({ state, patch }: ObjectStepProps) {
  const { t } = useTranslation();

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Button
          type="button"
          variant={state.mode === "select" ? "default" : "outline"}
          onClick={() => patch({ mode: "select" })}
        >
          {t("BackendRegistration_ModeSelect")}
        </Button>
        <Button
          type="button"
          variant={state.mode === "new" ? "default" : "outline"}
          onClick={() => patch({ mode: "new" })}
        >
          {t("BackendRegistration_ModeNew")}
        </Button>
      </div>

      {state.mode === "select" ? (
        <div className="space-y-3">
          <Field label={t("BackendRegistration_ObjectSelect_Header")}>
            <Select
              aria-label={t("BackendRegistration_ObjectSelect_Header")}
              value={state.selectedObjectId}
              onChange={(event) => patch({ selectedObjectId: event.target.value })}
              disabled={state.availableObjects.length === 0}
            >
              <option value="">—</option>
              {state.availableObjects.map((object) => (
                <option key={object.objectId} value={object.objectId}>
                  {object.objectName ?? object.objectId}
                </option>
              ))}
            </Select>
          </Field>

          <Button
            type="button"
            variant="outline"
            disabled={!state.selectedObjectId}
            onClick={() => patch({ editExpanded: !state.editExpanded })}
          >
            {t("BackendRegistration_EditToggle")}
          </Button>

          {state.editExpanded && (
            <div className="space-y-2 rounded-md border border-[hsl(var(--border))] p-3">
              <Field label={t("BackendRegistration_ObjectName_Header")}>
                <Input
                  aria-label={t("BackendRegistration_ObjectName_Header")}
                  value={state.editObjectName}
                  onChange={(event) => patch({ editObjectName: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_StartTime_Header")}>
                <Input
                  aria-label={t("BackendRegistration_StartTime_Header")}
                  value={state.editObjectStartTime}
                  onChange={(event) => patch({ editObjectStartTime: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_EndTime_Header")}>
                <Input
                  aria-label={t("BackendRegistration_EndTime_Header")}
                  value={state.editObjectEndTime}
                  onChange={(event) => patch({ editObjectEndTime: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_OperationStatus_Header")}>
                <Select
                  aria-label={t("BackendRegistration_OperationStatus_Header")}
                  value={state.editObjectOperationStatus}
                  onChange={(event) => patch({ editObjectOperationStatus: event.target.value })}
                >
                  <option value="">—</option>
                  {OPERATION_STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("BackendRegistration_BoardId_Header")}>
                <Input
                  aria-label={t("BackendRegistration_BoardId_Header")}
                  value={state.editObjectBoardId}
                  onChange={(event) => patch({ editObjectBoardId: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_BoardType_Header")}>
                <Input
                  aria-label={t("BackendRegistration_BoardType_Header")}
                  value={state.editObjectBoardType}
                  onChange={(event) => patch({ editObjectBoardType: event.target.value })}
                />
              </Field>
              <Field label={t("BackendRegistration_FirmwareVersion_Header")}>
                <Input
                  aria-label={t("BackendRegistration_FirmwareVersion_Header")}
                  value={state.editObjectFirmwareVersion}
                  onChange={(event) => patch({ editObjectFirmwareVersion: event.target.value })}
                />
              </Field>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <Field label={t("BackendRegistration_ObjectName_Header")}>
            <Input
              aria-label={t("BackendRegistration_ObjectName_Header")}
              value={state.newObjectName}
              onChange={(event) => patch({ newObjectName: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_StartTime_Header")}>
            <Input
              aria-label={t("BackendRegistration_StartTime_Header")}
              value={state.newObjectStartTime}
              onChange={(event) => patch({ newObjectStartTime: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_EndTime_Header")}>
            <Input
              aria-label={t("BackendRegistration_EndTime_Header")}
              value={state.newObjectEndTime}
              onChange={(event) => patch({ newObjectEndTime: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_OperationStatus_Header")}>
            <Select
              aria-label={t("BackendRegistration_OperationStatus_Header")}
              value={state.newObjectOperationStatus}
              onChange={(event) => patch({ newObjectOperationStatus: event.target.value })}
            >
              {OPERATION_STATUS_OPTIONS.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("BackendRegistration_BoardId_Header")}>
            <Input
              aria-label={t("BackendRegistration_BoardId_Header")}
              value={state.newObjectBoardId}
              onChange={(event) => patch({ newObjectBoardId: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_BoardType_Header")}>
            <Input
              aria-label={t("BackendRegistration_BoardType_Header")}
              value={state.newObjectBoardType}
              onChange={(event) => patch({ newObjectBoardType: event.target.value })}
            />
          </Field>
          <Field label={t("BackendRegistration_FirmwareVersion_Header")}>
            <Input
              aria-label={t("BackendRegistration_FirmwareVersion_Header")}
              value={state.newObjectFirmwareVersion}
              onChange={(event) => patch({ newObjectFirmwareVersion: event.target.value })}
            />
          </Field>
        </div>
      )}
    </div>
  );
}
