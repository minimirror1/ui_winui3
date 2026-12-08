import { useEffect, useState } from "react";
import { apiKeyGetPresence } from "@/ipc/backend";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { isApiKeyPromptSkipped } from "./apiKeyPromptSkip";

/**
 * Port of `App.xaml.cs:39-65`'s boot sequence: check whether a backend API key is already
 * stored and, if not, show the startup prompt before deciding whether Phase 10's background
 * services (`StartBackendServices()`) are allowed to start. No `XamlRoot` readiness wait is
 * needed here — the dialog already renders through a portal once mounted.
 *
 * Returns whether the prompt should currently be shown; the caller renders
 * `ApiKeyPromptDialog` with it and passes `dismiss` as its close handler. `checked` turns true once
 * the key check settled, so the legacy-import dialog can wait until this prompt is decided.
 */
export function useBackendApiKeyBoot() {
  const [promptOpen, setPromptOpen] = useState(false);
  // Whether the key check has settled (either way), so later startup dialogs can wait for this one.
  const [checked, setChecked] = useState(false);
  const setBackendTasksAllowed = useBackendSettingsStore((state) => state.setBackendTasksAllowed);

  useEffect(() => {
    let active = true;
    apiKeyGetPresence()
      .then((present) => {
        if (!active) {
          return;
        }
        setBackendTasksAllowed(present);
        if (!present && !isApiKeyPromptSkipped()) {
          setPromptOpen(true);
        }
        setChecked(true);
      })
      .catch(() => {
        // No Tauri backend (tests / web preview) — skip the boot prompt, gate stays closed.
        if (active) {
          setChecked(true);
        }
      });
    return () => {
      active = false;
    };
  }, [setBackendTasksAllowed]);

  return { promptOpen, checked, dismiss: () => setPromptOpen(false) };
}
