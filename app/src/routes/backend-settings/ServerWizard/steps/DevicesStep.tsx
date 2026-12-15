import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { backendSaveSettingsQuiet } from "@/ipc/backend";
import { cn } from "@/lib/cn";
import { linkedObjetName, resolveDeviceDisplayName } from "@/lib/deviceName";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { useSavedDevicesStore } from "@/stores/savedDevicesStore";
import { classifyIpcError, isOffline, OFFLINE_ERROR, type WizardError } from "../classifyWizardError";
import { buildMappingsOnlyDto, linkedObjetNames, objectsOfChosenPc } from "../commitPlan";
import { hostOf, type StepProps } from "../constants";
import { ErrorBlock } from "../ErrorBlock";
import { newNameIssues, type DeviceTarget, type NewNameIssue } from "../machine";
import { mergeDevices, suggestMappings, summarizeRows, summaryKey, uniqueObjects } from "../suggestMappings";
import { applySettingsToStore, currentSettingsDto } from "../useCommitRunner";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

const ISSUE_TEXT: Record<Exclude<NewNameIssue, "pending">, string> = {
  blank: "RegWizard_Devices_NewNameBlank",
  duplicate: "RegWizard_Devices_NewNameDuplicate",
  duplicateRow: "RegWizard_Devices_NewNameDuplicateRow",
};

const encode = (target: DeviceTarget) => (target.kind === "object" ? `obj:${target.objectId}` : target.kind);

function decode(value: string): DeviceTarget {
  if (value.startsWith("obj:")) {
    return { kind: "object", objectId: value.slice(4) };
  }
  return value === "create" ? { kind: "create" } : { kind: "none" };
}

/**
 * Screen 5 (§B.7): one row per device with its server object, pre-paired by saved mapping or
 * name. In the devices-only fix-up mode ("장치 연결 고치기") it saves the mappings directly and
 * offers no "새로 만들기" (that mode never writes to the server).
 */
export function DevicesStep({ state, dispatch, onBack, onLater, onDone }: StepProps & { onDone: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const devicesOnly = state.mode === "devicesOnly";
  const savedList = useSavedDevicesStore((s) => s.list);
  const savedLoaded = useSavedDevicesStore((s) => s.loaded);
  const loadSaved = useSavedDevicesStore((s) => s.load);
  const liveDevices = useDeviceStore((s) => s.devices);
  const liveOrder = useDeviceStore((s) => s.order);
  const mappings = useBackendSettingsStore((s) => s.deviceObjectMappings);
  const cachedObjects = useBackendSettingsStore((s) => s.serverObjects);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<WizardError | null>(null);

  useEffect(() => {
    if (!savedLoaded) {
      void loadSaved();
    }
  }, [savedLoaded, loadSaved]);

  const objects = useMemo(
    () => (devicesOnly ? uniqueObjects(cachedObjects) : objectsOfChosenPc(state)),
    [devicesOnly, cachedObjects, state],
  );
  const rows = state.devices.rows;
  const devices = useMemo(
    () =>
      mergeDevices(
        [
          // Rows from saved progress keep their devices even before the device lists load.
          ...Object.entries(rows).map(([id, row]) => ({ id: Number(id), name: row.name })),
          ...(savedList?.devices ?? []).map((device) => ({ id: device.id, name: device.name })),
        ],
        liveOrder.filter((id) => liveDevices[id]).map((id) => ({ id, name: liveDevices[id].name })),
        mappings,
        (id) => t("Device_DefaultName", { id }),
      ),
    [rows, savedList, liveOrder, liveDevices, mappings, t],
  );
  const deviceKey = devices.map((device) => device.id).join(",");
  const rowKey = Object.keys(state.devices.rows).sort((a, b) => Number(a) - Number(b)).join(",");

  // An existing PC's objects come with the store detail; suggesting before it arrives would
  // treat the PC as empty and propose creating every device.
  const choice = state.pc.choice;
  const waitingForObjects =
    !devicesOnly && choice?.kind === "existing" && !state.store.detail?.pcs.some((pc) => pc.pcId === choice.pcId);

  // Suggest on arrival, and again whenever the device list grows/shrinks — hand-picked rows stay.
  useEffect(() => {
    if (waitingForObjects || (state.devices.suggested && deviceKey === rowKey)) {
      return;
    }
    dispatch({
      type: "DEVICES_SUGGESTED",
      rows: suggestMappings({
        devices,
        objects,
        savedMappings: mappings,
        existing: state.devices.rows,
        allowCreate: !devicesOnly,
      }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-suggest only on these keys; devices/objects/mappings are captured as of then
  }, [deviceKey, state.devices.suggested, waitingForObjects]);

  const summary = summarizeRows(state.devices.rows);
  const summaryLine = summaryKey(summary);
  const usedBy = new Map<string, number>();
  for (const [id, row] of Object.entries(state.devices.rows)) {
    if (row.target.kind === "object") {
      usedBy.set(row.target.objectId, Number(id));
    }
  }
  const serverOnly = objects.filter((object) => !usedBy.has(object.objectId));
  const issues = newNameIssues(state);
  const namesInvalid = Object.keys(issues).length > 0;

  const save = async () => {
    if (isOffline()) {
      setSaveError(OFFLINE_ERROR);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const result = await backendSaveSettingsQuiet(buildMappingsOnlyDto(currentSettingsDto(), state));
      applySettingsToStore(result.settings);
      // Never rejects: a saved-list failure is toasted and does not fail the save.
      await useSavedDevicesStore.getState().applyObjetNames(linkedObjetNames(state, objects));
      onDone();
    } catch (err) {
      setSaveError(classifyIpcError(err));
    } finally {
      setSaving(false);
    }
  };

  const allNone = summary.matched === 0 && summary.create === 0;
  const primary = devicesOnly
    ? { label: t("RegWizard_Save"), onClick: () => void save(), busy: saving }
    : {
        label: allNone ? t("RegWizard_Devices_Later") : t("RegWizard_Next"),
        onClick: () => dispatch({ type: "NEXT" }),
        busy: waitingForObjects,
        // A blank or duplicate new objet name would only come back as a server error.
        disabled: namesInvalid,
      };

  return (
    <WizardFrame
      mode={state.mode}
      step="devices"
      title={t("RegWizard_Devices_Title")}
      description={t("RegWizard_Devices_Desc")}
      primary={primary}
      onBack={onBack}
      onLater={onLater}
    >
      {waitingForObjects ? (
        <StatusLine tone="muted">{t("RegWizard_Loading")}</StatusLine>
      ) : devices.length === 0 ? (
        <div className="space-y-2 rounded-md border border-dashed border-border p-4">
          <p className="text-sm font-semibold">{t("RegWizard_Devices_EmptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("RegWizard_Devices_EmptyDesc")}</p>
          <Button variant="outline" onClick={() => navigate("/setup/connection")}>
            {t("RegWizard_Devices_FindDevices")}
          </Button>
        </div>
      ) : (
        <>
          {summaryLine !== null && (
            <StatusLine tone="muted">{t(summaryLine, { matched: summary.matched, create: summary.create })}</StatusLine>
          )}
          {state.devices.released !== null && (
            <p aria-live="polite" className="text-sm text-[var(--conn-caution-fg)]">
              {t("RegWizard_Devices_Released", { id: state.devices.released })}
            </p>
          )}
          <ul className="divide-y divide-border rounded-md border border-border">
            {devices.map((device) => {
              const row = state.devices.rows[String(device.id)];
              const live = liveDevices[device.id];
              const connected = Boolean(live?.isConnected);
              const displayName = resolveDeviceDisplayName(
                {
                  id: device.id,
                  savedName: savedList?.devices.find((saved) => saved.id === device.id)?.name,
                  objetName: linkedObjetName(device.id, mappings, cachedObjects),
                  liveName: device.name,
                },
                t,
              );
              const label = t("RegWizard_Devices_SelectLabel", { name: displayName });
              const issue = issues[String(device.id)];
              return (
                <li key={device.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm">
                    {t("RegWizard_Devices_RowLabel", { id: device.id, name: displayName })}
                    <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <span
                        aria-hidden="true"
                        className={cn("inline-block h-2 w-2 rounded-full", connected ? "bg-[var(--conn-connected)]" : "bg-[var(--conn-neutral)]")}
                      />
                      {connected ? t("RegWizard_Devices_Connected") : t("RegWizard_Devices_NotResponding")}
                    </span>
                  </span>
                  <Select
                    aria-label={label}
                    className="w-64"
                    value={row ? encode(row.target) : "none"}
                    onChange={(event) =>
                      dispatch({ type: "DEVICE_TARGET", deviceId: device.id, target: decode(event.target.value) })
                    }
                  >
                    {!devicesOnly && <option value="create">{t("RegWizard_Devices_OptCreateNew")}</option>}
                    {objects.map((object) => {
                      const other = usedBy.get(object.objectId);
                      const suffix = other !== undefined && other !== device.id ? ` ${t("RegWizard_Devices_UsedBy", { id: other })}` : "";
                      return (
                        <option key={object.objectId} value={`obj:${object.objectId}`}>
                          {(object.objectName ?? object.objectId) + suffix}
                        </option>
                      );
                    })}
                    <option value="none">{t("RegWizard_Devices_OptNone")}</option>
                  </Select>
                  {!devicesOnly && row?.target.kind === "create" && (
                    <div className="basis-full">
                      <WizardField
                        id={`wizard-device-${device.id}-new-name`}
                        label={t("RegWizard_Devices_NewNameLabel", { name: displayName })}
                        error={issue && issue !== "pending" ? t(ISSUE_TEXT[issue]) : null}
                      >
                        {(field) => (
                          <Input
                            {...field}
                            className="w-full"
                            value={row.newName ?? ""}
                            onChange={(event) =>
                              dispatch({ type: "DEVICE_NEW_NAME", deviceId: device.id, name: event.target.value })
                            }
                          />
                        )}
                      </WizardField>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {serverOnly.length > 0 && (
        <Disclosure summary={t("RegWizard_Devices_ServerOnly", { count: serverOnly.length })} className="text-sm">
          <ul className="mt-2 list-disc pl-5 text-sm">
            {serverOnly.map((object) => (
              <li key={object.objectId}>{object.objectName ?? object.objectId}</li>
            ))}
          </ul>
        </Disclosure>
      )}

      {saveError && (
        <ErrorBlock
          error={saveError}
          host={hostOf(state.server.baseUrl)}
          apiKeyPresent={apiKeyPresent}
          actions={{ onRetry: () => void save() }}
        />
      )}
    </WizardFrame>
  );
}
