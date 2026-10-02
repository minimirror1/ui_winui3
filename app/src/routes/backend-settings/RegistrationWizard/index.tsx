import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  backendCreateObject,
  backendCreatePc,
  backendCreateStore,
  backendGetStoreDetail,
  backendUpdateObject,
  backendUpdatePc,
  backendUpdateStore,
} from "@/ipc/backend";
import { useBackendSettingsStore, type RegistrationResult } from "@/stores/backendSettingsStore";
import { ObjectStep } from "./ObjectStep";
import { parseInvariantFloat } from "./invariantFloat";
import { PcStep } from "./PcStep";
import { StoreStep } from "./StoreStep";
import {
  createInitialFormState,
  hasAnyObjectEdit,
  hasAnyPcEdit,
  hasAnyStoreEdit,
  storeEditSnapshot,
  type RegistrationFormState,
} from "./types";
import { canGoNext } from "./validation";

export interface RegistrationWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function nullIfEmpty(value: string): string | null {
  return value.trim() === "" ? null : value;
}

const STEP_TITLE_KEYS = {
  1: "BackendRegistration_Step1Title",
  2: "BackendRegistration_Step2Title",
  3: "BackendRegistration_Step3Title",
} as const;

/**
 * Port of `BackendRegistrationDialog` / `BackendRegistrationViewModel` — a 3-step Store -> PC ->
 * Object wizard, each step offering "select an existing one" or "create a new one". Opened from
 * [`ServerPanel`]'s registration button, gated on a country code already being selected
 * (`IsRegistrationAvailable`).
 *
 * **No rollback across steps** (matches WinUI): if step 2 or 3 fails after step 1 already created
 * a store/PC on the server, that creation is left in place — see
 * `BackendRegistration_PartialCreateWarning` below.
 */
export function RegistrationWizard({ open, onOpenChange }: RegistrationWizardProps) {
  const { t } = useTranslation();
  const availableStores = useBackendSettingsStore((state) => state.storeList);
  const applyRegistrationResult = useBackendSettingsStore((state) => state.applyRegistrationResult);

  const [state, setState] = useState<RegistrationFormState>(createInitialFormState);

  useEffect(() => {
    if (open) {
      // A fresh wizard per open, like `new BackendRegistrationViewModel(...)` in WinUI.
      setState(createInitialFormState());
    }
  }, [open]);

  const patch = (partial: Partial<RegistrationFormState>) =>
    setState((previous) => ({ ...previous, ...partial }));

  const toggleEdit = async () => {
    const expanding = !state.editExpanded;
    patch({ editExpanded: expanding });
    if (!expanding || state.step !== 1 || state.mode !== "select" || !state.selectedStoreId) {
      return;
    }

    const store = availableStores.find((candidate) => candidate.storeId === state.selectedStoreId);
    patch({
      editStoreName: store?.storeName ?? "",
      editStoreCountryCode: store?.countryCode ?? "",
      editStoreAddress: "",
      editStoreLatitude: "",
      editStoreLongitude: "",
      editStoreTimezone: "",
    });

    try {
      const detail = await backendGetStoreDetail(state.selectedStoreId);
      setState((previous) => {
        const next: RegistrationFormState = {
          ...previous,
          editStoreName: detail.storeName ?? previous.editStoreName,
          editStoreCountryCode: detail.countryCode ?? previous.editStoreCountryCode,
          editStoreAddress: detail.address ?? "",
          editStoreLatitude: detail.latitude !== null ? String(detail.latitude) : "",
          editStoreLongitude: detail.longitude !== null ? String(detail.longitude) : "",
          editStoreTimezone: detail.timezone ?? "",
        };
        return { ...next, originalStoreEdit: storeEditSnapshot(next) };
      });
    } catch (err) {
      patch({
        statusMessage: err instanceof Error ? err.message : String(err),
        originalStoreEdit: storeEditSnapshot(state),
      });
    }
  };

  const processStoreStep = async (): Promise<boolean> => {
    if (state.mode === "select") {
      const store = availableStores.find((candidate) => candidate.storeId === state.selectedStoreId);
      if (!store) {
        return false;
      }

      if (state.editExpanded && hasAnyStoreEdit(state)) {
        try {
          const result = await backendUpdateStore(state.selectedStoreId, {
            storeName: nullIfEmpty(state.editStoreName),
            countryCode: nullIfEmpty(state.editStoreCountryCode),
            address: nullIfEmpty(state.editStoreAddress),
            latitude: parseInvariantFloat(state.editStoreLatitude),
            longitude: parseInvariantFloat(state.editStoreLongitude),
            timezone: nullIfEmpty(state.editStoreTimezone),
          });
          if (!result.success) {
            patch({ statusMessage: result.message });
            return false;
          }
        } catch (err) {
          patch({ statusMessage: err instanceof Error ? err.message : String(err) });
          return false;
        }
      }

      try {
        const detail = await backendGetStoreDetail(state.selectedStoreId);
        patch({
          resolvedStoreId: state.selectedStoreId,
          resolvedStoreName: store.storeName,
          resolvedCountryCode: store.countryCode,
          availablePcs: detail.pcs,
        });
      } catch (err) {
        patch({ statusMessage: err instanceof Error ? err.message : String(err) });
        return false;
      }
      return true;
    }

    const latitude = parseInvariantFloat(state.newStoreLatitude);
    const longitude = parseInvariantFloat(state.newStoreLongitude);
    if (latitude === null || longitude === null) {
      return false;
    }

    try {
      const created = await backendCreateStore({
        storeName: state.newStoreName,
        countryCode: state.newStoreCountryCode,
        address: state.newStoreAddress,
        latitude,
        longitude,
        timezone: state.newStoreTimezone,
        operateTimes: state.operateTimes,
      });
      patch({
        resolvedStoreId: created.id,
        resolvedStoreName: created.storeName,
        resolvedCountryCode: state.newStoreCountryCode,
        availablePcs: [],
      });
    } catch (err) {
      patch({ statusMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
    return true;
  };

  const processPcStep = async (): Promise<boolean> => {
    if (state.mode === "select") {
      const pc = state.availablePcs.find((candidate) => candidate.pcId === state.selectedPcId);
      if (!pc) {
        return false;
      }

      if (state.editExpanded && hasAnyPcEdit(state)) {
        try {
          const result = await backendUpdatePc(state.resolvedStoreId, state.selectedPcId, {
            pcName: state.editPcName.trim() === "" ? pc.pcName ?? "" : state.editPcName,
            swVersion: state.editPcSwVersion.trim() === "" ? pc.swVersion ?? "" : state.editPcSwVersion,
          });
          if (!result.success) {
            patch({ statusMessage: result.message });
            return false;
          }
        } catch (err) {
          patch({ statusMessage: err instanceof Error ? err.message : String(err) });
          return false;
        }
      }

      patch({
        resolvedPcId: pc.pcId,
        resolvedPcName: pc.pcName,
        availableObjects: pc.objects,
      });
      return true;
    }

    try {
      const created = await backendCreatePc(state.resolvedStoreId, {
        pcName: state.newPcName,
        swVersion: state.newPcSwVersion,
      });
      patch({
        resolvedPcId: created.pcId,
        resolvedPcName: state.newPcName,
        availableObjects: [],
      });
    } catch (err) {
      patch({ statusMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
    return true;
  };

  const processObjectStep = async (): Promise<RegistrationResult | null> => {
    if (state.mode === "select") {
      const object = state.availableObjects.find(
        (candidate) => candidate.objectId === state.selectedObjectId,
      );
      if (!object) {
        return null;
      }

      if (state.editExpanded && hasAnyObjectEdit(state)) {
        const hasTimeRange =
          state.editObjectStartTime.trim() !== "" && state.editObjectEndTime.trim() !== "";
        const hasFirmware = state.editObjectBoardId.trim() !== "";
        try {
          const result = await backendUpdateObject(object.objectId, {
            objectName: nullIfEmpty(state.editObjectName),
            objectOperationTime: hasTimeRange
              ? { startTime: state.editObjectStartTime, endTime: state.editObjectEndTime }
              : null,
            firmwareVersion: hasFirmware
              ? {
                  boardId: state.editObjectBoardId,
                  boardType: state.editObjectBoardType,
                  version: state.editObjectFirmwareVersion,
                }
              : null,
            operationStatus: nullIfEmpty(state.editObjectOperationStatus),
          });
          if (!result.success) {
            patch({ statusMessage: result.message });
            return null;
          }
        } catch (err) {
          patch({ statusMessage: err instanceof Error ? err.message : String(err) });
          return null;
        }
      }

      return {
        storeId: state.resolvedStoreId,
        storeName: state.resolvedStoreName,
        countryCode: state.resolvedCountryCode,
        pcId: state.resolvedPcId,
        pcName: state.resolvedPcName,
        objectId: object.objectId,
        objectName: object.objectName,
      };
    }

    try {
      const created = await backendCreateObject(state.resolvedStoreId, state.resolvedPcId, {
        objectName: state.newObjectName,
        objectOperationTime: { startTime: state.newObjectStartTime, endTime: state.newObjectEndTime },
        // WinUI's `NewObjectScheduleFlag` has no required-field check and defaults `false`; this
        // port drops its UI toggle (unused by the backend's own PLAY/STOP/REPEAT scheduling) and
        // always sends that default.
        scheduleFlag: false,
        firmwareVersion: {
          boardId: state.newObjectBoardId,
          boardType: state.newObjectBoardType,
          version: state.newObjectFirmwareVersion,
        },
        operationStatus: state.newObjectOperationStatus,
      });
      return {
        storeId: state.resolvedStoreId,
        storeName: state.resolvedStoreName,
        countryCode: state.resolvedCountryCode,
        pcId: state.resolvedPcId,
        pcName: state.resolvedPcName,
        objectId: created.objectId,
        objectName: state.newObjectName,
      };
    } catch (err) {
      patch({ statusMessage: err instanceof Error ? err.message : String(err) });
      return null;
    }
  };

  const handleNext = async () => {
    patch({ busy: true, statusMessage: "" });
    try {
      if (state.step === 1) {
        if (!(await processStoreStep())) {
          return;
        }
        patch({ step: 2, mode: "select", editExpanded: false });
        return;
      }

      if (state.step === 2) {
        if (!(await processPcStep())) {
          return;
        }
        patch({ step: 3, mode: "select", editExpanded: false });
        return;
      }

      const result = await processObjectStep();
      if (!result) {
        return;
      }
      await applyRegistrationResult(result);
      onOpenChange(false);
    } finally {
      patch({ busy: false });
    }
  };

  const handleBack = () => {
    if (state.step > 1) {
      patch({ step: (state.step - 1) as 1 | 2, mode: "select", editExpanded: false });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle>{t(STEP_TITLE_KEYS[state.step])}</DialogTitle>
      </DialogHeader>

      <div className="min-w-[420px] max-h-[70vh] space-y-4 overflow-y-auto">
        <p className="text-xs text-[hsl(var(--muted-foreground))]">
          {t("BackendRegistration_PartialCreateWarning")}
        </p>

        {state.step === 1 && (
          <StoreStep
            state={state}
            patch={patch}
            availableStores={availableStores}
            onToggleEdit={() => void toggleEdit()}
          />
        )}
        {state.step === 2 && <PcStep state={state} patch={patch} />}
        {state.step === 3 && <ObjectStep state={state} patch={patch} />}

        {state.statusMessage && <p className="text-sm text-[var(--conn-critical)]">{state.statusMessage}</p>}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          {t("BackendRegistration_CancelButton")}
        </Button>
        {state.step > 1 && (
          <Button variant="outline" disabled={state.busy} onClick={handleBack}>
            {t("BackendRegistration_BackButton")}
          </Button>
        )}
        <Button disabled={state.busy || !canGoNext(state)} onClick={() => void handleNext()}>
          {state.step < 3 ? t("BackendRegistration_NextButton") : t("BackendRegistration_FinishButton")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
