import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, Plus, RefreshCw, ShieldCheck, TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { DateOverride, DateOverrideSnapshot } from "@/ipc/dateOverride";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { useDateOverrideStore, type DateOverrideEditFailure } from "@/stores/dateOverride";
import { useToastStore } from "@/stores/toastStore";
import { weekdaysIn } from "./dates";
import { HistoryDialog } from "./HistoryDialog";
import { AUTO_RETRIES, overrideLists, overrideSummary, overrideView, RECHECK_INTERVAL_MIN, type OverrideView } from "./model";
import { OverrideCalendar } from "./OverrideCalendar";
import { OverrideDialog } from "./OverrideDialog";
import { OverrideRow, type OverrideRowActions } from "./OverrideRow";
import { daysText, editFailureText, whenText } from "./text";

type OpenDialog =
  | { type: "add" }
  | { type: "edit"; override: DateOverride }
  | { type: "delete"; id: string }
  | { type: "history"; target: { id: string; title: string } | "all" };

/**
 * 「날짜별 예외」: the dates on which this PC's devices are closed or keep other hours, and how far each one is.
 * Everything on it edits the list or asks the Rust worker to look again — the worker does every read and write.
 * `focusedId` is the override a toast's "details" asked for.
 */
export function DateOverrideTab({ focusedId }: { focusedId: string | null }) {
  const { t } = useTranslation();
  const snapshot = useDateOverrideStore((state) => state.snapshot);

  if (!snapshot) {
    return (
      <p role="status" className="rounded-lg border border-border bg-card p-6 text-center text-sm text-muted-foreground">
        {t("DateOverride_Loading")}
      </p>
    );
  }
  return <Content snapshot={snapshot} focusedId={focusedId} />;
}

function Content({ snapshot, focusedId }: { snapshot: DateOverrideSnapshot; focusedId: string | null }) {
  const { t } = useTranslation();
  const pcName = useBackendSettingsStore((state) => state.pcName) || t("DateOverride_ThisPc");
  const reconcileOverrides = useDateOverrideStore((state) => state.reconcileOverrides);
  const setOverrideEnabled = useDateOverrideStore((state) => state.setOverrideEnabled);
  const reincludeOverrideDevice = useDateOverrideStore((state) => state.reincludeOverrideDevice);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [checking, setChecking] = useState(false);
  const close = () => setDialog(null);

  const lists = overrideLists(snapshot);
  const summary = overrideSummary(snapshot, lists);
  const deviceCount = snapshot.devices.length;
  const find = (id: string) => snapshot.overrides.find((override) => override.id === id);

  /** Reports a refused edit that was made from the list, where there is no dialog to say it in. */
  const report = async (edit: Promise<DateOverrideEditFailure | null>) => {
    const failure = await edit;
    const message = failure && editFailureText(failure, t);
    if (message) useToastStore.getState().show(message, { variant: "error" });
  };

  const actions: OverrideRowActions = {
    onEdit: (id) => {
      const override = find(id);
      if (override) setDialog({ type: "edit", override });
    },
    onDelete: (id) => setDialog({ type: "delete", id }),
    onHistory: (id) => setDialog({ type: "history", target: { id, title: find(id)?.title || t("DateOverride_Untitled") } }),
    onSetEnabled: (id, enabled) => void report(setOverrideEnabled(id, enabled)),
    onReinclude: (id, deviceId) => void report(reincludeOverrideDevice(id, deviceId)),
  };

  const list = (views: OverrideView[]) =>
    views.map((view) => (
      <OverrideRow
        key={view.override.id}
        snapshot={snapshot}
        view={view}
        focused={view.override.id === focusedId}
        actions={actions}
      />
    ));
  const deleting = dialog?.type === "delete" ? find(dialog.id) : undefined;

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 shadow-surface">
      {!snapshot.workerRunning && <Banner>{t("DateOverride_Banner_BackendOff")}</Banner>}
      {snapshot.storageWarning && (
        <Banner title={snapshot.storageWarning}>{t("DateOverride_Banner_Storage")}</Banner>
      )}

      <header className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="mr-auto min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="whitespace-nowrap rounded bg-[var(--ops-device-chip-bg)] px-[7px] py-[3px] text-2xs font-semibold text-[var(--ops-device-chip-fg)]">
              {t("DateOverride_ThisPc")}
            </span>
            <h2 className="text-sm font-semibold">{t("DateOverride_Title")}</h2>
            <span className="text-xs text-muted-foreground">
              {t("DateOverride_Header_Meta", { pc: pcName, count: deviceCount })}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {[
              t("DateOverride_Summary", { ...summary }),
              t("DateOverride_Summary_Baseline", { ok: summary.baselineKnown, total: summary.deviceCount }),
              t("DateOverride_Summary_Reconcile", {
                time: whenText(snapshot.lastReconcileAt, { ...snapshot, seconds: true }, t),
                interval: RECHECK_INTERVAL_MIN,
                next: whenText(snapshot.nextRecheckAt, snapshot, t),
              }),
            ].join(" · ")}
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            pending={checking}
            disabled={!snapshot.workerRunning}
            onClick={() => {
              setChecking(true);
              void reconcileOverrides().finally(() => setChecking(false));
            }}
            icon={<RefreshCw size={14} aria-hidden="true" />}
          >
            {t("DateOverride_Action_ReconcileNow")}
          </Button>
          <Button onClick={() => setDialog({ type: "add" })} icon={<Plus size={14} aria-hidden="true" />}>
            {t("DateOverride_Action_Add")}
          </Button>
        </div>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem] xl:grid-cols-[minmax(0,1fr)_21.5rem]">
        <div className="min-w-0 space-y-4">
          {snapshot.overrides.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title={t("DateOverride_Empty_Title")}
              description={t("DateOverride_Empty_Body")}
            />
          ) : (
            <section aria-labelledby="date-override-current" className="space-y-1.5">
              <h3 id="date-override-current" className="text-xs font-semibold text-muted-foreground">
                {t("DateOverride_Group_Upcoming", { count: lists.current.length })}
              </h3>
              {lists.current.length > 0 ? (
                <ul className="space-y-1.5">{list(lists.current)}</ul>
              ) : (
                <p className="text-sm text-muted-foreground">{t("DateOverride_Empty_Current")}</p>
              )}
            </section>
          )}
          {lists.past.length > 0 && (
            <section aria-labelledby="date-override-past" className="space-y-1.5">
              <div className="flex items-center">
                <h3 id="date-override-past" className="mr-auto text-xs font-semibold text-muted-foreground">
                  {t("DateOverride_Group_Past", { count: lists.past.length })}
                </h3>
                <Button variant="ghost" size="xs" onClick={() => setDialog({ type: "history", target: "all" })}>
                  {t("DateOverride_Action_History_All")}
                </Button>
              </div>
              <ul className="space-y-1.5">{list(lists.past)}</ul>
            </section>
          )}
        </div>

        <aside aria-label={t("DateOverride_Side_Label")} className="space-y-3 text-xs">
          <OverrideCalendar snapshot={snapshot} views={[...lists.current, ...lists.past]} />
          <p className="flex items-start gap-2 rounded-md bg-[var(--ops-override-highlight)] px-3 py-2">
            <ShieldCheck size={14} aria-hidden="true" className="mt-px shrink-0 text-[var(--ops-override)]" />
            <span>
              <strong className="font-semibold">{t("DateOverride_Rule_Title")}</strong> — {t("DateOverride_Rule_Body")}
            </span>
          </p>
          <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-muted-foreground">{t("DateOverride_Side_Target_Label")}</dt>
            <dd>{t("DateOverride_Side_Target", { pc: pcName, count: deviceCount })}</dd>
            <dt className="text-muted-foreground">{t("DateOverride_Side_Reconcile_Label")}</dt>
            <dd>{t("DateOverride_Side_Reconcile", { interval: RECHECK_INTERVAL_MIN })}</dd>
            <dt className="text-muted-foreground">{t("DateOverride_Side_Failure_Label")}</dt>
            <dd>{t("DateOverride_Side_Failure", { retries: AUTO_RETRIES })}</dd>
            <dt className="text-muted-foreground">{t("DateOverride_Side_Audit_Label")}</dt>
            <dd className="wrap-anywhere">{t("DateOverride_Side_Audit")}</dd>
          </dl>
        </aside>
      </div>

      {(dialog?.type === "add" || dialog?.type === "edit") && (
        <OverrideDialog snapshot={snapshot} editing={dialog.type === "edit" ? dialog.override : null} onClose={close} />
      )}
      {dialog?.type === "history" && <HistoryDialog target={dialog.target} onClose={close} />}
      {deleting && <DeleteDialog view={overrideView(snapshot, deleting)} onClose={close} report={report} />}
    </div>
  );
}

function Banner({ title, children }: { title?: string; children: string }) {
  return (
    <p
      role="status"
      title={title}
      className="flex items-center gap-2 rounded-md border-l-2 border-[var(--callout-caution-border)] bg-[var(--conn-caution-bg)] px-3 py-2 text-sm"
    >
      <TriangleAlert size={15} aria-hidden="true" className="shrink-0 text-[var(--conn-caution-fg)]" />
      {children}
    </p>
  );
}

/** Asks before an override goes, since the devices that hold it are written back at once. */
function DeleteDialog({
  view,
  onClose,
  report,
}: {
  view: OverrideView;
  onClose: () => void;
  report: (edit: Promise<DateOverrideEditFailure | null>) => Promise<void>;
}) {
  const { t } = useTranslation();
  const deleteOverride = useDateOverrideStore((state) => state.deleteOverride);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const { override, devices, counts } = view;
  // A device without a baseline was never written to.
  const written = devices.length - counts.held;

  return (
    <Dialog open onOpenChange={(open) => !open && !deleting && onClose()} initialFocusRef={cancelRef}>
      <DialogHeader>
        <DialogTitle>{t("DateOverride_Delete_Title", { title: override.title || t("DateOverride_Untitled") })}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="text-sm text-muted-foreground">
          {written > 0
            ? t("DateOverride_Delete_Confirm", {
                count: written,
                day: daysText(weekdaysIn(override.dateFrom, override.dateTo), t),
              })
            : t("DateOverride_Delete_Confirm_NotApplied")}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button ref={cancelRef} variant="outline" disabled={deleting} onClick={onClose}>
          {t("DateOverride_Dialog_Cancel")}
        </Button>
        <Button
          variant="danger"
          pending={deleting}
          onClick={() => {
            setDeleting(true);
            void report(deleteOverride(override.id)).then(onClose);
          }}
        >
          {t("DateOverride_Action_Delete")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
