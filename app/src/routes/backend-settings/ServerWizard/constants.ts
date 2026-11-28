import type { Dispatch } from "react";
import type { WizardEvent, WizardState } from "./machine";

/** The shipped default (`acc_core::settings` `BackendSettings::default`). */
export const DEFAULT_BASE_URL = "https://robot-monitor-api.innergm.com";

/** `https://host/...` → `host`; the input itself when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** A full `http(s)://host` address (§C `RegWizard_Field_Url`). */
export function isValidServerUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && parsed.host !== "";
  } catch {
    return false;
  }
}

/** Every step component's props. */
export interface StepProps {
  state: WizardState;
  dispatch: Dispatch<WizardEvent>;
  onBack?: () => void;
  onLater: () => void;
}

/** Removes every occurrence of `secret` from `text` — the typed key never reaches an error block. */
export function scrub(text: string | null, secret: string): string | null {
  if (text === null || secret === "") {
    return text;
  }
  return text.split(secret).join("•••");
}

/** Seed values the steps read besides the wizard state (app settings). */
export interface WizardEnv {
  pingTimeZoneId: string;
}
