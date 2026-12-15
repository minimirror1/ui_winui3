import { useCallback, useRef, useState, type Dispatch } from "react";
import {
  backendConnectionTestQuiet,
  backendCreateObject,
  backendCreatePc,
  backendCreateStore,
  backendSaveSettingsQuiet,
  backendUpdatePc,
} from "@/ipc/backend";
import type { BackendSettingsDto } from "@/ipc/BackendSettingsDto";
import { applyStoreRegionDefault } from "@/lib/storeRegionDefault";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { classifyIpcError, isOffline, OFFLINE_ERROR, type WizardError } from "./classifyWizardError";
import {
  buildCommitPlan,
  buildObjectRequest,
  buildSettingsDto,
  buildStoreRequest,
  createdObjetNames,
  devicesToCreate,
  effectivePcId,
  effectivePcName,
  effectiveStoreId,
  linkedObjetNames,
  objectsOfChosenPc,
  type CommitAction,
  type CommitItem,
} from "./commitPlan";
import { isRegisterOnly, newObjectName, reducer, type WizardEvent, type WizardState } from "./machine";
import { clearProgress, saveProgress } from "./persistence";

export type ItemStatus = "pending" | "running" | "done" | "error";

export interface CommitRunnerState {
  items: CommitItem[];
  statuses: Partial<Record<CommitAction, ItemStatus>>;
  objectsDone: number;
  running: boolean;
  failure: { action: CommitAction; error: WizardError } | null;
  /** The final connection check: `warn` still counts as a finished registration (§B.8). */
  verify: "ok" | "warn" | null;
}

/** Writes a saved `BackendSettingsDto` back into the shared store, as `hydrate()` would. */
export function applySettingsToStore(settings: BackendSettingsDto): void {
  useBackendSettingsStore.setState({
    isSyncEnabled: settings.isSyncEnabled,
    baseUrl: settings.baseUrl,
    bearerToken: settings.bearerToken,
    storeId: settings.storeId,
    storeName: settings.storeName,
    storeCountryCode: settings.storeCountryCode,
    pcId: settings.pcId,
    pcName: settings.pcName,
    softwareVersion: settings.softwareVersion,
    deviceObjectMappings: settings.deviceObjectMappings,
    serverObjects: settings.serverObjects,
    syncIntervalSeconds: settings.syncIntervalSeconds,
  });
}

/** The store's current draft as a `BackendSettingsDto` — the base every wizard save starts from. */
export function currentSettingsDto(): BackendSettingsDto {
  const state = useBackendSettingsStore.getState();
  return {
    isSyncEnabled: state.isSyncEnabled,
    baseUrl: state.baseUrl,
    bearerToken: state.bearerToken,
    storeId: state.storeId,
    storeName: state.storeName,
    storeCountryCode: state.storeCountryCode,
    pcId: state.pcId,
    pcName: state.pcName,
    softwareVersion: state.softwareVersion,
    deviceObjectMappings: state.deviceObjectMappings,
    serverObjects: state.serverObjects,
    syncIntervalSeconds: state.syncIntervalSeconds,
  };
}

const IDLE_RUNNER: CommitRunnerState = {
  items: [],
  statuses: {},
  objectsDone: 0,
  running: false,
  failure: null,
  verify: null,
};

/**
 * Runs [`buildCommitPlan`] strictly in order (§E.3 item 5). Each created id is dispatched *and*
 * persisted the moment it exists, so a failure, retry or app restart never creates it twice.
 */
export function useCommitRunner(state: WizardState, dispatch: Dispatch<WizardEvent>) {
  const [runner, setRunner] = useState<CommitRunnerState>(IDLE_RUNNER);
  const stateRef = useRef(state);
  stateRef.current = state;

  const run = useCallback(async () => {
    let working = stateRef.current;
    const apply = (event: WizardEvent) => {
      working = reducer(working, event);
      dispatch(event);
      saveProgress(working);
    };

    const items = buildCommitPlan(working);
    const statuses: Partial<Record<CommitAction, ItemStatus>> = {};
    for (const item of items) {
      statuses[item.action] = item.done ? "done" : "pending";
    }
    const update = (patch: Partial<CommitRunnerState>) => setRunner((previous) => ({ ...previous, ...patch }));
    const setStatus = (action: CommitAction, status: ItemStatus) => {
      statuses[action] = status;
      update({ statuses: { ...statuses } });
    };

    setRunner({ items, statuses: { ...statuses }, objectsDone: items.find((i) => i.action === "createObjects")?.doneCount ?? 0, running: true, failure: null, verify: null });
    dispatch({ type: "COMMIT_START" });

    for (const item of items) {
      if (item.done) {
        continue;
      }
      setStatus(item.action, "running");
      if (item.action !== "verify" && isOffline()) {
        setStatus(item.action, "error");
        update({ running: false, failure: { action: item.action, error: OFFLINE_ERROR } });
        return;
      }
      try {
        switch (item.action) {
          case "createStore": {
            const choice = working.store.choice;
            if (choice?.kind !== "new") {
              break;
            }
            const created = await backendCreateStore(buildStoreRequest(choice, working.store.country));
            apply({ type: "CREATED", patch: { storeId: created.id } });
            break;
          }
          case "createPc": {
            const created = await backendCreatePc(effectiveStoreId(working) ?? "", {
              pcName: effectivePcName(working),
              swVersion: useBackendSettingsStore.getState().softwareVersion,
            });
            apply({ type: "CREATED", patch: { pcId: created.pcId } });
            break;
          }
          case "updatePc": {
            const result = await backendUpdatePc(effectiveStoreId(working) ?? "", effectivePcId(working) ?? "", {
              pcName: effectivePcName(working),
              swVersion: useBackendSettingsStore.getState().softwareVersion,
            });
            if (!result.success) {
              throw new Error(result.message);
            }
            break;
          }
          case "createObjects": {
            for (const deviceId of devicesToCreate(working)) {
              const key = String(deviceId);
              if (working.created.objectIds[key]) {
                continue;
              }
              const row = working.devices.rows[key];
              const created = await backendCreateObject(
                effectiveStoreId(working) ?? "",
                effectivePcId(working) ?? "",
                buildObjectRequest(deviceId, newObjectName(row)),
              );
              apply({ type: "CREATED", patch: { objectIds: { [key]: created.objectId } } });
              update({ objectsDone: Object.keys(working.created.objectIds).length });
            }
            break;
          }
          case "save": {
            const result = await backendSaveSettingsQuiet(buildSettingsDto(currentSettingsDto(), working));
            applySettingsToStore(result.settings);
            // Never rejects: a saved-list failure is toasted and does not fail the registration.
            await useSavedDevicesStore
              .getState()
              .applyObjetNames([...linkedObjetNames(working, objectsOfChosenPc(working)), ...createdObjetNames(working)]);
            break;
          }
          case "verify": {
            let verify: "ok" | "warn" = "warn";
            try {
              if (!isOffline()) {
                const report = await backendConnectionTestQuiet(null);
                verify = report.overall === "Pass" ? "ok" : "warn";
              }
            } catch {
              // Registration already succeeded; the done screen shows a caution line instead.
            }
            update({ verify });
            break;
          }
        }
        setStatus(item.action, "done");
      } catch (err) {
        setStatus(item.action, "error");
        update({ running: false, failure: { action: item.action, error: classifyIpcError(err) } });
        return;
      }
    }

    update({ running: false });
    clearProgress();
    dispatch({ type: "COMMIT_DONE" });
    if (isRegisterOnly(working)) {
      return; // Nothing was assigned locally, so no region default either.
    }

    // The newly assigned store's region becomes the PING country/time-zone default right away
    // (local settings only; once per store, so an earlier manual choice for it stays).
    const { storeId, storeCountryCode } = useBackendSettingsStore.getState();
    if (storeId) {
      void applyStoreRegionDefault({ storeId, fallbackCountry: storeCountryCode }).catch(() => {});
    }
  }, [dispatch]);

  return { runner, run };
}
