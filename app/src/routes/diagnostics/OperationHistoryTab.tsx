import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Copy, History, OctagonAlert, RefreshCw } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { opLogRecent, type OpLogEntry } from "@/ipc/opLog";
import { settingsOpenFolder } from "@/ipc/settings";
import { intToPaddedId } from "@/lib/format";
import { useTransientSuccess } from "@/lib/useTransientSuccess";
import { announce } from "@/shell/announcer";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

const ACTOR_KINDS = ["desktop", "lan_web", "server_sse", "scheduler", "system"];

/** The scalar and list parameters as `key=value`; nested objects are left to the file. */
function paramsText(params: OpLogEntry["params"]): string {
  return Object.entries(params)
    .flatMap(([key, value]) => {
      const list = Array.isArray(value) ? value : [value];
      return list.every((item) => ["string", "number", "boolean"].includes(typeof item))
        ? [`${key}=${list.join(",")}`]
        : [];
    })
    .join(" · ");
}

function CopyIdButton({ id }: { id: string }) {
  const { t } = useTranslation();
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  const succeeded = useTransientSuccess(copiedAt);

  const copy = async () => {
    try {
      await writeText(id);
    } catch {
      // No clipboard (web preview) — the id is on screen to select.
      return;
    }
    setCopiedAt(Date.now());
    announce(t("OpHistory_Copied"));
  };

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={t("OpHistory_CopyId", { id })}
      title={t("OpHistory_CopyId", { id })}
      icon={<Copy size={14} aria-hidden="true" />}
      succeeded={succeeded}
      onClick={() => void copy()}
    />
  );
}

/**
 * `/diagnostics/history` — `operation-history.jsonl`, newest first. Source, device and errors-only are
 * filtered by the backend over the whole file; the search text narrows the entries already shown.
 */
export function OperationHistoryTab() {
  const { t } = useTranslation();
  const [actor, setActor] = useState("");
  const [device, setDevice] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [entries, setEntries] = useState<OpLogEntry[] | "loading" | "failed">("loading");
  const [pending, setPending] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    setPending(true);
    let read: OpLogEntry[] | "failed";
    try {
      read = await opLogRecent({
        actor: actor || undefined,
        device: device === "" ? undefined : Number(device),
        errorsOnly,
      });
    } catch {
      read = "failed";
    }
    // A slower answer for an earlier filter must not replace a newer one.
    if (request !== latest.current) return;
    setEntries(read);
    setPending(false);
  }, [actor, device, errorsOnly]);

  useEffect(() => {
    void load();
  }, [load]);

  const actorText = ({ kind, role, label }: OpLogEntry["actor"]) =>
    [
      t(`OpHistory_Actor.${kind}`, { defaultValue: kind }),
      role && t(`OpHistory_Role.${role}`, { defaultValue: role }),
      label,
    ]
      .filter(Boolean)
      .join(" · ");
  const actionText = (action: string) => t(`OpHistory_Action.${action}`, { defaultValue: action });
  const targetsText = (targets: number[]) => targets.map((id) => `#${intToPaddedId(id)}`).join(", ");

  const needle = search.trim().toLowerCase();
  const shown = Array.isArray(entries)
    ? entries.filter(
        (entry) =>
          needle === "" ||
          [
            entry.op_id,
            entry.action,
            actionText(entry.action),
            actorText(entry.actor),
            targetsText(entry.targets),
            entry.error_code,
            paramsText(entry.params),
          ]
            .join("\n")
            .toLowerCase()
            .includes(needle),
      )
    : [];
  const filtered = actor !== "" || device !== "" || errorsOnly || needle !== "";

  const clearFilters = () => {
    setActor("");
    setDevice("");
    setErrorsOnly(false);
    setSearch("");
  };

  const header = "px-2 py-1.5 text-left font-medium text-muted-foreground";
  const cell = "px-2 py-1.5 align-middle";

  return (
    <div className="space-y-3">
      <div className="space-y-1 text-xs text-muted-foreground">
        <p>{t("OpHistory_Desc")}</p>
        <p>{t("OpHistory_LogHint")}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          {t("OpHistory_Filter_Actor")}
          <Select value={actor} onChange={(event) => setActor(event.target.value)}>
            <option value="">{t("OpHistory_Filter_Actor_All")}</option>
            {ACTOR_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`OpHistory_Actor.${kind}`)}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex items-center gap-2">
          {t("OpHistory_Filter_Device")}
          <Input
            inputMode="numeric"
            value={device}
            onChange={(event) => setDevice(event.target.value.replace(/\D/g, "").slice(0, 3))}
            className="w-16"
          />
        </label>
        <label className="flex items-center gap-2">
          {t("OpHistory_Filter_Search")}
          <Input
            type="search"
            value={search}
            placeholder={t("OpHistory_Filter_SearchPlaceholder")}
            onChange={(event) => setSearch(event.target.value)}
            className="w-56"
          />
        </label>
        <div className="flex items-center gap-2">
          <Switch
            checked={errorsOnly}
            onCheckedChange={setErrorsOnly}
            aria-label={t("OpHistory_Filter_ErrorsOnly")}
          />
          <span aria-hidden="true">{t("OpHistory_Filter_ErrorsOnly")}</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          icon={<RefreshCw size={14} aria-hidden="true" />}
          pending={pending}
          onClick={() => void load()}
        >
          {t("OpHistory_Refresh")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void settingsOpenFolder().catch(() => {
              // `ipc/invoke.ts` already toasted this.
            })
          }
        >
          {t("OpHistory_OpenFolder")}
        </Button>
        {shown.length > 0 && (
          <span className="ml-auto text-xs text-muted-foreground">
            {t("OpHistory_Shown", { shown: shown.length })}
          </span>
        )}
      </div>

      {!Array.isArray(entries) ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t(entries === "loading" ? "OpHistory_Loading" : "OpHistory_LoadFailed")}
        </p>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={History}
          title={t(filtered ? "OpHistory_NoMatch" : "OpHistory_Empty")}
          description={t(filtered ? "OpHistory_NoMatch_Desc" : "OpHistory_Empty_Desc")}
          primaryAction={
            filtered ? { label: t("OpHistory_Filter_Clear"), onClick: clearFilters } : undefined
          }
        />
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border">
              <th scope="col" className={header}>{t("OpHistory_Col_Time")}</th>
              <th scope="col" className={header}>{t("OpHistory_Col_Actor")}</th>
              <th scope="col" className={header}>{t("OpHistory_Col_Action")}</th>
              <th scope="col" className={header}>{t("OpHistory_Col_Targets")}</th>
              <th scope="col" className={header}>{t("OpHistory_Col_Outcome")}</th>
              <th scope="col" className={header}>{t("OpHistory_Col_OpId")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((entry) => (
              <tr key={entry.op_id} className="border-b border-border">
                <td className={`${cell} tabular-nums`}>{entry.local.replace("T", " ")}</td>
                <td className={`${cell} wrap-anywhere`}>{actorText(entry.actor)}</td>
                <td className={`${cell} wrap-anywhere`}>
                  {actionText(entry.action)}
                  <div className="text-muted-foreground">{paramsText(entry.params)}</div>
                </td>
                <td className={cell}>{targetsText(entry.targets) || "—"}</td>
                <td className={cell}>
                  {/* One line, no taller than the 24px copy button, so a failed row keeps the others' height. */}
                  <div className="flex flex-wrap items-center gap-x-1.5">
                    {entry.outcome === "error" ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-current px-2 py-0.5 font-semibold text-[color:var(--danger)]">
                        <OctagonAlert size={12} aria-hidden="true" className="shrink-0" />
                        {t("OpHistory_Outcome.error")}
                      </span>
                    ) : (
                      t(`OpHistory_Outcome.${entry.outcome}`)
                    )}
                    {entry.error_code && (
                      <span className="font-mono text-muted-foreground">{entry.error_code}</span>
                    )}
                  </div>
                </td>
                <td className={`${cell} whitespace-nowrap`}>
                  <div className="flex items-center gap-1">
                    <span className="font-mono">{entry.op_id}</span>
                    <CopyIdButton id={entry.op_id} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
