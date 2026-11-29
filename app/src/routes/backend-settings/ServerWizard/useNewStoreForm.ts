import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import type { BackendStoreSummaryDto } from "@/ipc/BackendStoreSummaryDto";
import type { WizardEnv } from "./constants";
import { parseInvariantFloat } from "./invariantFloat";
import type { NewStoreDraft, StoreChoice } from "./machine";
import { fold } from "./useStoreCatalog";

export interface FormErrors {
  name?: string;
  address?: string;
  lat?: string;
  lng?: string;
}

/** Form order — the error summary lists invalid fields in this order. */
export const FIELD_KEYS = ["name", "address", "lat", "lng"] as const;

function defaultTimezone(env: WizardEnv): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || env.pingTimeZoneId;
  } catch {
    return env.pingTimeZoneId;
  }
}

/**
 * The store screen's "new store" form: the draft, its validation, and the duplicate-name second
 * confirmation. `onProceed` gets the trimmed draft once it is valid (and confirmed, if its name is
 * already in `stores`).
 */
export function useNewStoreForm({
  choice,
  env,
  stores,
  onProceed,
}: {
  choice: StoreChoice | null;
  env: WizardEnv;
  stores: BackendStoreSummaryDto[];
  onProceed: (draft: NewStoreDraft) => void;
}) {
  const { t } = useTranslation();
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

  /** Readies the form to be shown, with `name` typed in when given. */
  const open = (name: string) => {
    setForm((previous) => ({ ...previous, name: name || previous.name }));
    setErrors({});
    setFailedSubmits(0);
    setDuplicateAsk(false);
    setTimeout(() => nameRef.current?.focus(), 0);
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

  const duplicateName =
    form.name.trim() !== "" && stores.some((store) => fold(store.storeName ?? "") === fold(form.name));

  const proceed = () => {
    onProceed({ ...form, name: form.name.trim(), address: form.address.trim() });
  };

  /** The form's 계속: validate, ask about a duplicate name, then proceed. */
  const submit = () => {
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
    proceed();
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

  const cancelDuplicate = () => {
    setDuplicateAsk(false);
    nameRef.current?.focus();
  };

  const confirmDuplicate = () => {
    setConfirmedDuplicate(fold(form.name));
    setDuplicateAsk(false);
    proceed();
  };

  useEffect(() => {
    if (duplicateAsk) {
      // Keep the name field (and its warning) in sight above the block it is asking about.
      keepNameRef.current?.focus({ preventScroll: true });
      nameRef.current?.closest("[data-wizard-field]")?.scrollIntoView?.({ block: "start" }); // jsdom has none
    }
  }, [duplicateAsk]);

  return {
    form,
    setForm,
    errors,
    invalidKeys,
    moreOpen,
    setMoreOpen,
    duplicateName,
    duplicateAsk,
    endDuplicateAsk: () => setDuplicateAsk(false),
    refs: { summaryRef, keepNameRef, nameRef, addressRef, latRef, lngRef },
    open,
    change,
    blurCheck,
    submit,
    focusField,
    cancelDuplicate,
    confirmDuplicate,
  };
}

export type NewStoreFormApi = ReturnType<typeof useNewStoreForm>;
