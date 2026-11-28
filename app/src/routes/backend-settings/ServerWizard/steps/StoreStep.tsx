import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { CountryCodeInput } from "@/components/CountryCodeInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { Input } from "@/components/ui/input";
import { backendGetStoreDetail, backendGetStoreList } from "@/ipc/backend";
import type { BackendStoreDetailDto } from "@/ipc/BackendStoreDetailDto";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import { cn } from "@/lib/cn";
import { parseCountryCode } from "@/lib/countries";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { classifyIpcError, isOffline, OFFLINE_ERROR, type WizardError } from "../classifyWizardError";
import { hostOf, type StepProps, type WizardEnv } from "../constants";
import { ErrorBlock } from "../ErrorBlock";
import { countryName } from "../format";
import { parseInvariantFloat } from "../invariantFloat";
import type { NewStoreDraft, StoreChoice } from "../machine";
import { StatusLine, WizardField, WizardFrame } from "../WizardFrame";

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, "");

type ListState =
  | { status: "loading" }
  | { status: "loaded"; stores: BackendStoreSummaryDto[] }
  | { status: "error"; error: WizardError };

interface FormErrors {
  name?: string;
  address?: string;
  lat?: string;
  lng?: string;
}

/** Form order — the error summary lists invalid fields in this order. */
const FIELD_KEYS = ["name", "address", "lat", "lng"] as const;
const FIELD_LABELS: Record<keyof FormErrors, string> = {
  name: "RegWizard_Store_NewName",
  address: "RegWizard_Store_NewAddress",
  lat: "RegWizard_Store_Lat",
  lng: "RegWizard_Store_Lng",
};

function defaultTimezone(env: WizardEnv): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || env.pingTimeZoneId;
  } catch {
    return env.pingTimeZoneId;
  }
}

/**
 * Screen 3 (§B.5): pick the store from a searchable list, or create one in place. Nothing is
 * created here — a new store is only a draft until screen 6's 등록하기.
 */
export function StoreStep({ state, dispatch, onBack, onLater, env }: StepProps & { env: WizardEnv }) {
  const { t, i18n } = useTranslation();
  const savedStoreId = useBackendSettingsStore((s) => s.storeId);
  const apiKeyPresent = useBackendSettingsStore((s) => s.apiKeyPresent);
  const choice = state.store.choice;

  const [countryText, setCountryText] = useState(state.store.country);
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>(
    choice?.kind === "existing" ? choice.storeId : "",
  );
  const [details, setDetails] = useState<Record<string, BackendStoreDetailDto>>(() =>
    state.store.detail ? { [state.store.detail.storeId]: state.store.detail } : {},
  );
  const [detailError, setDetailError] = useState<WizardError | null>(null);
  const [continuing, setContinuing] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(choice?.kind === "new");
  const [form, setForm] = useState<NewStoreDraft>(
    choice?.kind === "new"
      ? choice
      : { kind: "new", name: "", address: "", timezone: defaultTimezone(env), lat: "", lng: "" },
  );
  const [errors, setErrors] = useState<FormErrors>({});
  // Counts failed 계속 presses; the error summary shows only after one (0 = not tried yet).
  const [failedSubmits, setFailedSubmits] = useState(0);
  const [moreOpen, setMoreOpen] = useState(Boolean(form.lat || form.lng));
  const summaryRef = useRef<HTMLDivElement>(null);
  // Duplicate-name second confirmation: open while asking; `confirmedDuplicate` is the folded name
  // already confirmed (a draft carried back from a later step was confirmed or not a duplicate).
  const [duplicateAsk, setDuplicateAsk] = useState(false);
  const [confirmedDuplicate, setConfirmedDuplicate] = useState<string | null>(
    choice?.kind === "new" ? fold(choice.name) : null,
  );
  const keepNameRef = useRef<HTMLButtonElement>(null);
  const listGeneration = useRef(0);
  const nameRef = useRef<HTMLInputElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const latRef = useRef<HTMLInputElement>(null);
  const lngRef = useRef<HTMLInputElement>(null);
  const pointerDown = useRef(false);

  useEffect(() => {
    const down = () => {
      pointerDown.current = true;
    };
    const up = () => {
      pointerDown.current = false;
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  const loadList = async (country: string) => {
    const mine = ++listGeneration.current;
    if (isOffline()) {
      setList({ status: "error", error: OFFLINE_ERROR });
      return;
    }
    setList({ status: "loading" });
    try {
      const stores = await backendGetStoreList(country);
      if (mine === listGeneration.current) {
        setList({ status: "loaded", stores });
      }
    } catch (err) {
      if (mine === listGeneration.current) {
        setList({ status: "error", error: classifyIpcError(err) });
      }
    }
  };

  useEffect(() => {
    void loadList(state.store.country);
  }, [state.store.country]);

  const stores = useMemo(() => (list.status === "loaded" ? list.stores : []), [list]);
  const visible = useMemo(() => {
    const needle = fold(query);
    const filtered = stores.filter((store) => fold(store.storeName ?? "").includes(needle));
    // The store this PC is registered to now goes first.
    return [...filtered].sort((a, b) => Number(b.storeId === savedStoreId) - Number(a.storeId === savedStoreId));
  }, [stores, query, savedStoreId]);

  // Pre-select the current store once the list shows it.
  useEffect(() => {
    if (!selectedId && savedStoreId && stores.some((store) => store.storeId === savedStoreId)) {
      setSelectedId(savedStoreId);
    }
  }, [stores, savedStoreId, selectedId]);

  const fetchDetail = async (storeId: string): Promise<BackendStoreDetailDto | null> => {
    if (details[storeId]) {
      return details[storeId];
    }
    if (isOffline()) {
      setDetailError(OFFLINE_ERROR);
      return null;
    }
    setDetailError(null);
    try {
      const detail = await backendGetStoreDetail(storeId);
      setDetails((previous) => ({ ...previous, [storeId]: detail }));
      return detail;
    } catch (err) {
      setDetailError(classifyIpcError(err));
      return null;
    }
  };

  const select = (storeId: string) => {
    setSelectedId(storeId);
    setPickError(null);
    void fetchDetail(storeId);
  };

  const openForm = (name: string) => {
    setForm((previous) => ({ ...previous, name: name || previous.name }));
    setFormOpen(true);
    setErrors({});
    setFailedSubmits(0);
    setDuplicateAsk(false);
    setTimeout(() => nameRef.current?.focus(), 0);
  };

  /** Mirrors the reducer: leaving a store already created on the server asks first. */
  const needsConfirm = (next: StoreChoice) => {
    if (!state.created.storeId || !choice) {
      return false;
    }
    if (next.kind === "existing") {
      return !(choice.kind === "existing" && choice.storeId === next.storeId);
    }
    return !(choice.kind === "new" && choice.name.trim() === next.name.trim());
  };

  const continueExisting = async () => {
    const store = stores.find((candidate) => candidate.storeId === selectedId);
    if (!store) {
      setPickError(t("RegWizard_Store_PickRequired"));
      return;
    }
    setContinuing(true);
    const detail = await fetchDetail(store.storeId);
    setContinuing(false);
    if (!detail) {
      return;
    }
    const next = { kind: "existing" as const, storeId: store.storeId, storeName: store.storeName ?? store.storeId };
    dispatch({ type: "STORE_CHOICE", choice: next });
    if (needsConfirm(next)) {
      return; // The confirm dialog finishes the move (`confirmChange`).
    }
    dispatch({ type: "STORE_DETAIL", detail });
    dispatch({ type: "NEXT" });
  };

  const fieldError = (key: keyof FormErrors, value: string): string | undefined => {
    if (key === "name" || key === "address") {
      if (value.trim()) {
        return undefined;
      }
      return t(key === "name" ? "RegWizard_Store_NewNameRequired" : "RegWizard_Store_NewAddressRequired");
    }
    return value.trim() && parseInvariantFloat(value) === null ? t("RegWizard_Field_Number") : undefined;
  };

  /** Typing never adds an error, but re-checks one already shown so a fixed field clears at once. */
  const change = (key: keyof FormErrors, value: string) => {
    setForm({ ...form, [key]: value });
    if (key === "name") {
      setDuplicateAsk(false);
      if (fold(value) !== confirmedDuplicate) {
        setConfirmedDuplicate(null);
      }
    }
    setErrors((e) => (e[key] ? { ...e, [key]: fieldError(key, value) } : e));
  };

  /**
   * Blur check. When the blur comes from pressing a control, the error line waits until that
   * press has clicked: inserting it mid-press shifts the layout and the click lands on nothing.
   */
  const blurCheck = (key: "name" | "address") => {
    const value = form[key];
    const apply = () => setErrors((e) => ({ ...e, [key]: fieldError(key, value) }));
    if (pointerDown.current) {
      window.addEventListener("pointerup", () => setTimeout(apply, 0), { once: true });
    } else {
      apply();
    }
  };

  const continueNew = () => {
    const next: FormErrors = {
      name: fieldError("name", form.name),
      address: fieldError("address", form.address),
      lat: fieldError("lat", form.lat),
      lng: fieldError("lng", form.lng),
    };
    setErrors(next);
    const first = FIELD_KEYS.find((key) => next[key]);
    if (first) {
      setFailedSubmits((n) => n + 1);
      focusField(first);
      return;
    }
    if (duplicateName && fold(form.name) !== confirmedDuplicate) {
      setDuplicateAsk(true);
      return;
    }
    proceedNew();
  };

  /** Lat/lng live in the "더 입력하기" disclosure, which must be open (mounted) before focusing. */
  const focusField = (key: keyof FormErrors) => {
    if ((key === "lat" || key === "lng") && !moreOpen) {
      flushSync(() => setMoreOpen(true));
    }
    ({ name: nameRef, address: addressRef, lat: latRef, lng: lngRef })[key].current?.focus();
  };

  const invalidKeys = failedSubmits > 0 ? FIELD_KEYS.filter((key) => errors[key]) : [];

  // After a failed 계속 the summary goes to the top of the body (focus stays on the first invalid
  // field). The microtask runs after WizardFrame's reveal-on-error observer, which would otherwise
  // scroll a lower field into view and push the summary out.
  useEffect(() => {
    if (failedSubmits === 0) {
      return;
    }
    queueMicrotask(() => {
      const body = summaryRef.current?.closest("[data-wizard-body]");
      if (body) {
        body.scrollTop = 0;
      }
    });
  }, [failedSubmits]);

  const proceedNew = () => {
    const draft = { ...form, name: form.name.trim(), address: form.address.trim() };
    dispatch({ type: "STORE_CHOICE", choice: draft });
    if (!needsConfirm(draft)) {
      dispatch({ type: "NEXT" });
    }
  };

  const cancelDuplicate = () => {
    setDuplicateAsk(false);
    nameRef.current?.focus();
  };

  const confirmDuplicate = () => {
    setConfirmedDuplicate(fold(form.name));
    setDuplicateAsk(false);
    proceedNew();
  };

  useEffect(() => {
    if (duplicateAsk) {
      // Keep the name field (and its warning) in sight above the block it is asking about.
      keepNameRef.current?.focus({ preventScroll: true });
      nameRef.current?.closest("[data-wizard-field]")?.scrollIntoView?.({ block: "start" }); // jsdom has none
    }
  }, [duplicateAsk]);

  const confirmChange = () => {
    const pending = state.store.pendingChange;
    dispatch({ type: "STORE_CHANGE_CONFIRM" });
    if (pending?.kind === "existing" && details[pending.storeId]) {
      dispatch({ type: "STORE_DETAIL", detail: details[pending.storeId] });
    }
    dispatch({ type: "NEXT" });
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (visible.length === 0) {
      return;
    }
    const index = visible.findIndex((store) => store.storeId === selectedId);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const nextIndex =
        event.key === "ArrowDown" ? Math.min(index + 1, visible.length - 1) : Math.max(index - 1, 0);
      select(visible[nextIndex].storeId);
    } else if (event.key === "Enter" && index >= 0) {
      event.preventDefault();
      document.querySelector<HTMLButtonElement>("[data-wizard-primary]")?.focus();
    }
  };

  const duplicateName =
    form.name.trim() !== "" && stores.some((store) => fold(store.storeName ?? "") === fold(form.name));
  const country = countryName(state.store.country, i18n.language);
  const typedCode = parseCountryCode(countryText);
  // Empty list or no search match: creating a store is the only useful next step.
  const nothingToPick = list.status === "loaded" && visible.length === 0;

  return (
    <WizardFrame
      mode={state.mode}
      step="store"
      title={t(formOpen ? "RegWizard_Store_NewTitle" : "RegWizard_Store_Title")}
      description={t(formOpen ? "RegWizard_Store_NewDesc" : "RegWizard_Store_Desc")}
      primary={
        formOpen
          ? // While the duplicate-name block asks, its own buttons are the only way forward.
            { label: t("RegWizard_Store_PrimaryNew"), onClick: continueNew, disabled: duplicateAsk }
          : nothingToPick
            ? { label: t("RegWizard_Store_Create"), onClick: () => openForm(query.trim()) }
            : { label: t("RegWizard_Store_PrimaryExisting"), onClick: () => void continueExisting(), busy: continuing }
      }
      // With the form open, 이전 closes it back to the list instead of leaving the screen.
      onBack={
        formOpen
          ? () => {
              setFormOpen(false);
              setDuplicateAsk(false);
            }
          : onBack
      }
      onLater={onLater}
    >
      {formOpen && invalidKeys.length > 0 && (
        <div
          ref={summaryRef}
          role="alert"
          tabIndex={-1}
          aria-labelledby="wizard-store-error-summary-title"
          className="space-y-1.5 rounded-md border border-[var(--conn-critical)] p-3 focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]"
        >
          <p id="wizard-store-error-summary-title" className="text-sm font-semibold text-[var(--conn-critical)]">
            {t("RegWizard_Store_ErrorSummary", { count: invalidKeys.length })}
          </p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {invalidKeys.map((key) => (
              <li key={key}>
                <button type="button" className="underline" onClick={() => focusField(key)}>
                  {t(FIELD_LABELS[key])}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <div className="w-56 space-y-1">
          <label htmlFor="wizard-store-country" className="block text-sm font-medium">
            {t("RegWizard_Store_Country")}
          </label>
          <CountryCodeInput
            id="wizard-store-country"
            aria-describedby="wizard-store-country-help"
            listAlign="start"
            value={countryText}
            onChange={setCountryText}
            onCommit={(code) => {
              if (code !== state.store.country) {
                setSelectedId("");
                dispatch({ type: "STORE_COUNTRY", country: code });
              }
            }}
          />
          <p id="wizard-store-country-help" className="break-keep text-xs text-[hsl(var(--muted-foreground))]">
            {typedCode
              ? t("RegWizard_Store_CountryHelpNamed", { name: countryName(typedCode, i18n.language) })
              : t("RegWizard_Store_CountryHelp")}
          </p>
        </div>
        {!formOpen && (
          <div className="min-w-48 flex-1 space-y-1">
            <label htmlFor="wizard-store-search" className="block text-sm font-medium">
              {t("RegWizard_Store_Search")}
            </label>
            <Input
              id="wizard-store-search"
              className="w-full"
              placeholder={t("RegWizard_Store_SearchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
      </div>

      {!formOpen && (
        <>
          {list.status === "loading" && (
            <div aria-busy="true" className="space-y-2">
              <StatusLine tone="muted">{t("RegWizard_Store_Loading")}</StatusLine>
              {[0, 1, 2].map((row) => (
                <div key={row} className="h-9 animate-pulse rounded-md bg-[hsl(var(--muted))]" />
              ))}
            </div>
          )}
          {list.status === "error" && (
            <ErrorBlock
              error={list.error}
              variant="Store"
              host={hostOf(state.server.baseUrl)}
              apiKeyPresent={apiKeyPresent}
              actions={{
                onRetry: () => void loadList(state.store.country),
                onRefresh: () => void loadList(state.store.country),
                onReenterKey: () => dispatch({ type: "GOTO", step: "key" }),
              }}
            />
          )}
          {list.status === "loaded" && stores.length === 0 && (
            <div className="space-y-2 rounded-md border border-dashed border-[hsl(var(--border))] p-4">
              <p className="text-sm font-semibold">{t("RegWizard_Store_EmptyTitle", { country })}</p>
              <p className="text-sm text-[hsl(var(--muted-foreground))]">{t("RegWizard_Store_EmptyDesc")}</p>
            </div>
          )}
          {list.status === "loaded" && stores.length > 0 && visible.length === 0 && (
            <p className="text-sm">{t("RegWizard_Store_NoMatch", { query: query.trim() })}</p>
          )}
          {visible.length > 0 && (
            <div
              role="listbox"
              tabIndex={0}
              aria-label={t("RegWizard_Store_ListLabel")}
              aria-activedescendant={selectedId ? `wizard-store-${selectedId}` : undefined}
              onKeyDown={onListKeyDown}
              className="max-h-72 overflow-y-auto rounded-md border border-[hsl(var(--border))] outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--primary))]"
            >
              {visible.map((store) => {
                const selected = store.storeId === selectedId;
                const detail = details[store.storeId];
                return (
                  <div
                    key={store.storeId}
                    id={`wizard-store-${store.storeId}`}
                    role="option"
                    aria-selected={selected}
                    onClick={() => select(store.storeId)}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 border-b border-[hsl(var(--border))] px-3 py-2 last:border-0",
                      selected && "bg-[hsl(var(--muted))]",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 rounded-full border border-[hsl(var(--border))]",
                        selected && "border-4 border-[hsl(var(--primary))]",
                      )}
                    />
                    <span className="flex-1">
                      <span className="text-sm font-semibold">{store.storeName ?? store.storeId}</span>
                      {detail && (
                        <span className="ml-2 text-xs text-[hsl(var(--muted-foreground))]">
                          {t("RegWizard_Store_PcCount", { count: detail.pcs.length })}
                        </span>
                      )}
                    </span>
                    {store.storeId === savedStoreId && (
                      <span className="rounded bg-[var(--conn-success-bg)] px-1.5 py-0.5 text-xs text-[var(--conn-success-fg)]">
                        {t("RegWizard_Store_Current")}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {pickError && (
            <p role="alert" className="text-xs text-[var(--conn-critical)]">
              {pickError}
            </p>
          )}
          {detailError && (
            <ErrorBlock
              error={detailError}
              variant="Store"
              host={hostOf(state.server.baseUrl)}
              apiKeyPresent={apiKeyPresent}
              actions={{
                onRetry: () => void continueExisting(),
                onRefresh: () => {
                  setDetailError(null);
                  setSelectedId("");
                  void loadList(state.store.country);
                },
                onReenterKey: () => dispatch({ type: "GOTO", step: "key" }),
              }}
            />
          )}
          {list.status === "loaded" && visible.length > 0 && (
            <button type="button" className="text-sm underline" onClick={() => openForm(query.trim())}>
              {t("RegWizard_Store_CreateLink")}
            </button>
          )}
        </>
      )}

      {formOpen && (
        <div className="space-y-4">
          <WizardField
            id="wizard-store-name"
            label={t("RegWizard_Store_NewName")}
            required
            help={t("RegWizard_Store_NewNameHelp")}
            error={errors.name}
            warning={
              duplicateName ? (
                <>
                  {t("RegWizard_Store_NewNameDuplicate")}{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setQuery(form.name.trim());
                      setFormOpen(false);
                    }}
                  >
                    {t("RegWizard_Store_ShowInList")}
                  </button>
                </>
              ) : null
            }
          >
            {(field) => (
              <Input
                {...field}
                ref={nameRef}
                className="w-full"
                placeholder={t("RegWizard_Store_NewNamePlaceholder")}
                value={form.name}
                onChange={(event) => change("name", event.target.value)}
                onBlur={() => blurCheck("name")}
              />
            )}
          </WizardField>
          {duplicateAsk && (
            <div
              role="alertdialog"
              aria-labelledby="wizard-store-dup-title"
              aria-describedby="wizard-store-dup-desc"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  // Cancels only this block; the wizard's Esc (나중에 하기) must not also fire.
                  event.preventDefault();
                  event.stopPropagation();
                  cancelDuplicate();
                }
              }}
              className="space-y-3 rounded-md border border-[var(--conn-caution-fg)] bg-[hsl(var(--muted)/0.4)] p-4"
            >
              <p id="wizard-store-dup-title" className="text-sm font-semibold">
                {t("RegWizard_Store_DupConfirmTitle")}
              </p>
              <p id="wizard-store-dup-desc" className="break-keep text-sm">
                {t("RegWizard_Store_DupConfirmBody", { name: form.name.trim() })}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button ref={keepNameRef} onClick={cancelDuplicate}>
                  {t("RegWizard_Store_DupConfirmRename")}
                </Button>
                <Button variant="outline" onClick={confirmDuplicate}>
                  {t("RegWizard_Store_DupConfirmCreate")}
                </Button>
              </div>
            </div>
          )}
          <WizardField id="wizard-store-address" label={t("RegWizard_Store_NewAddress")} required error={errors.address}>
            {(field) => (
              <Input
                {...field}
                ref={addressRef}
                className="w-full"
                placeholder={t("RegWizard_Store_NewAddressPlaceholder")}
                value={form.address}
                onChange={(event) => change("address", event.target.value)}
                onBlur={() => blurCheck("address")}
              />
            )}
          </WizardField>
          <Disclosure summary={t("RegWizard_Store_More")} open={moreOpen} onOpenChange={setMoreOpen}>
            <div className="mt-3 space-y-3">
              <WizardField id="wizard-store-timezone" label={t("RegWizard_Store_Timezone")} help={t("RegWizard_Store_TimezoneHelp")}>
                {(field) => (
                  <Input {...field} className="w-full" value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} />
                )}
              </WizardField>
              <div className="grid grid-cols-2 gap-3">
                <WizardField id="wizard-store-lat" label={t("RegWizard_Store_Lat")} error={errors.lat}>
                  {(field) => (
                    <Input
                      {...field}
                      ref={latRef}
                      className="w-full"
                      inputMode="decimal"
                      placeholder={t("RegWizard_Store_LatPlaceholder")}
                      value={form.lat}
                      onChange={(event) => change("lat", event.target.value)}
                    />
                  )}
                </WizardField>
                <WizardField id="wizard-store-lng" label={t("RegWizard_Store_Lng")} error={errors.lng}>
                  {(field) => (
                    <Input
                      {...field}
                      ref={lngRef}
                      className="w-full"
                      inputMode="decimal"
                      placeholder={t("RegWizard_Store_LngPlaceholder")}
                      value={form.lng}
                      onChange={(event) => change("lng", event.target.value)}
                    />
                  )}
                </WizardField>
              </div>
              <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("RegWizard_Store_CoordHelp")}</p>
            </div>
          </Disclosure>
          <p className="text-xs text-[hsl(var(--muted-foreground))]">{t("RegWizard_Store_HoursNote")}</p>
        </div>
      )}

      <Dialog open={state.store.pendingChange !== null} onOpenChange={() => dispatch({ type: "STORE_CHANGE_CANCEL" })}>
        <DialogHeader>
          <DialogTitle>{t("RegWizard_Store_ChangeConfirmTitle")}</DialogTitle>
        </DialogHeader>
        <p className="max-w-sm text-sm">
          {t("RegWizard_Store_ChangeConfirm", {
            name: choice?.kind === "new" ? choice.name : choice?.kind === "existing" ? choice.storeName : "",
          })}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => dispatch({ type: "STORE_CHANGE_CANCEL" })}>
            {t("RegWizard_Store_ChangeConfirmNo")}
          </Button>
          <Button onClick={confirmChange}>{t("RegWizard_Store_ChangeConfirmYes")}</Button>
        </DialogFooter>
      </Dialog>
    </WizardFrame>
  );
}
