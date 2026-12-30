import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { CountryCodeInput } from "@/components/CountryCodeInput";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { parseCountryCode } from "@/lib/countries";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { hostOf, type StepProps, type WizardEnv } from "../constants";
import { countryName } from "../format";
import type { StoreChoice } from "../machine";
import { useNewStoreForm } from "../useNewStoreForm";
import { fold, useStoreCatalog } from "../useStoreCatalog";
import { WizardFrame } from "../WizardFrame";
import { NewStoreErrorSummary, NewStoreFields } from "./NewStoreForm";
import { StoreList } from "./StoreList";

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
  const { list, stores, reloadList, details, detailError, fetchDetail, clearDetailError } = useStoreCatalog(
    state.store.country,
    state.store.detail,
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>(
    choice?.kind === "existing" ? choice.storeId : "",
  );
  const [continuing, setContinuing] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(choice?.kind === "new");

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

  const select = (storeId: string) => {
    setSelectedId(storeId);
    setPickError(null);
    void fetchDetail(storeId);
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

  const newStore = useNewStoreForm({
    choice,
    env,
    stores,
    onProceed: (draft) => {
      dispatch({ type: "STORE_CHOICE", choice: draft });
      if (!needsConfirm(draft)) {
        dispatch({ type: "NEXT" });
      }
    },
  });

  const openForm = (name: string) => {
    newStore.open(name);
    setFormOpen(true);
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
            { label: t("RegWizard_Store_PrimaryNew"), onClick: newStore.submit, disabled: newStore.duplicateAsk }
          : nothingToPick
            ? { label: t("RegWizard_Store_Create"), onClick: () => openForm(query.trim()) }
            : { label: t("RegWizard_Store_PrimaryExisting"), onClick: () => void continueExisting(), busy: continuing }
      }
      // With the form open, 이전 closes it back to the list instead of leaving the screen.
      onBack={
        formOpen
          ? () => {
              setFormOpen(false);
              newStore.endDuplicateAsk();
            }
          : onBack
      }
      onLater={onLater}
    >
      {formOpen && <NewStoreErrorSummary form={newStore} />}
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
          <p id="wizard-store-country-help" className="text-xs text-muted-foreground">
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
        <StoreList
          list={list}
          stores={stores}
          visible={visible}
          query={query}
          country={country}
          selectedId={selectedId}
          savedStoreId={savedStoreId}
          details={details}
          pickError={pickError}
          detailError={detailError}
          host={hostOf(state.server.baseUrl)}
          apiKeyPresent={apiKeyPresent}
          onSelect={select}
          onListKeyDown={onListKeyDown}
          onRetryList={reloadList}
          onRetryDetail={() => void continueExisting()}
          onRefreshDetail={() => {
            clearDetailError();
            setSelectedId("");
            reloadList();
          }}
          onReenterKey={() => dispatch({ type: "GOTO", step: "key" })}
          onCreate={() => openForm(query.trim())}
        />
      )}

      {formOpen && (
        <NewStoreFields
          form={newStore}
          country={state.store.country}
          onShowInList={() => {
            setQuery(newStore.form.name.trim());
            setFormOpen(false);
          }}
        />
      )}

      <Dialog open={state.store.pendingChange !== null} onOpenChange={() => dispatch({ type: "STORE_CHANGE_CANCEL" })}>
        <DialogHeader>
          <DialogTitle>{t("RegWizard_Store_ChangeConfirmTitle")}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <p className="text-sm">
            {t("RegWizard_Store_ChangeConfirm", {
              name: choice?.kind === "new" ? choice.name : choice?.kind === "existing" ? choice.storeName : "",
            })}
          </p>
        </DialogBody>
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
