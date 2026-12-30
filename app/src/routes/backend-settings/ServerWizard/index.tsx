import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { backendGetStoreDetail } from "@/ipc/backend";
import { getAppSettings } from "@/ipc/settings";
import { DEFAULT_COUNTRY_CODE, DEFAULT_TIME_ZONE_ID } from "@/lib/time";
import { useBackendSettingsStore } from "@/stores/backendSettingsStore";
import { classifyIpcError, isOffline, OFFLINE_ERROR } from "./classifyWizardError";
import { DEFAULT_BASE_URL, type WizardEnv } from "./constants";
import { initialState, reducer, stepOrder, type Mode, type StepId, type WizardState } from "./machine";
import { clearProgress, loadProgress, restoreState, saveProgress, type SavedProgress } from "./persistence";
import { useCommitRunner } from "./useCommitRunner";
import { useNewNameDefaults } from "./useNewNameDefaults";
import { ApiKeyStep } from "./steps/ApiKeyStep";
import { CommitStep } from "./steps/CommitStep";
import { DevicesStep } from "./steps/DevicesStep";
import { DoneStep } from "./steps/DoneStep";
import { IntroStep } from "./steps/IntroStep";
import { PcStep } from "./steps/PcStep";
import { ReviewStep } from "./steps/ReviewStep";
import { ServerStep } from "./steps/ServerStep";
import { StoreStep } from "./steps/StoreStep";

const DETAIL_STEPS: readonly StepId[] = ["pc", "devices", "review"];

/**
 * `/setup/server/connect` — the store-server setup wizard (`docs/wizard-ux-redesign.md`). A page,
 * not a dialog: progress auto-saves (without secrets) so "나중에 하기" can simply leave, and the
 * status card offers "이어서 하기". Nothing is written to the server before screen 6's 등록하기
 * (the base URL is saved locally after screen 1 so the store list uses it, §E.3).
 */
export function ServerWizard({ mode, onExit }: { mode: Mode; onExit: () => void }) {
  const [ready, setReady] = useState<{ state: WizardState; saved: SavedProgress | null; env: WizardEnv } | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      // The wizard saves the whole settings draft, so it must start from the hydrated one.
      await useBackendSettingsStore.getState().hydrate();
      let pingCountryCode = "";
      let pingTimeZoneId = "";
      try {
        const settings = await getAppSettings();
        pingCountryCode = settings.pingCountryCode;
        pingTimeZoneId = settings.pingTimeZoneId;
      } catch {
        // No Tauri backend (tests / web preview).
      }
      if (cancelled) {
        return;
      }
      const store = useBackendSettingsStore.getState();
      let state = initialState({
        mode,
        baseUrl: store.baseUrl || DEFAULT_BASE_URL,
        country: store.storeCountryCode || pingCountryCode || DEFAULT_COUNTRY_CODE,
        syncEnabled: store.isSyncEnabled,
        apiKeyPresent: store.apiKeyPresent,
      });
      if (mode === "edit" && store.storeId) {
        // "등록 수정": every screen starts filled in with what is saved now.
        state = {
          ...state,
          store: { ...state.store, choice: { kind: "existing", storeId: store.storeId, storeName: store.storeName } },
          pc: store.pcId ? { choice: { kind: "existing", pcId: store.pcId, pcName: store.pcName, rename: store.pcName } } : state.pc,
        };
      }
      const saved = mode === "full" ? loadProgress() : null;
      setReady({ state, saved, env: { pingTimeZoneId: pingTimeZoneId || DEFAULT_TIME_ZONE_ID } });
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  if (!ready) {
    return null;
  }
  return <WizardBody initial={ready.state} saved={ready.saved} env={ready.env} onExit={onExit} />;
}

function WizardBody({
  initial,
  saved: initialSaved,
  env,
  onExit,
}: {
  initial: WizardState;
  saved: SavedProgress | null;
  env: WizardEnv;
  onExit: () => void;
}) {
  const [state, dispatch] = useReducer(reducer, initial);
  const [saved, setSaved] = useState(initialSaved);
  const { runner, run } = useCommitRunner(state, dispatch);
  useNewNameDefaults(state, dispatch);
  const detailGeneration = useRef(0);

  useEffect(() => {
    saveProgress(state);
  }, [state]);

  // Store detail is never persisted: (re)load it whenever a later screen needs it.
  const choice = state.store.choice;
  const needsDetail =
    choice?.kind === "existing" &&
    state.store.detail?.storeId !== choice.storeId &&
    DETAIL_STEPS.includes(state.step) &&
    state.store.load.status === "idle";
  const loadDetail = useCallback(
    async (storeId: string) => {
      const generation = ++detailGeneration.current;
      if (isOffline()) {
        dispatch({ type: "STORE_LOAD", check: { status: "error", error: OFFLINE_ERROR } });
        return;
      }
      dispatch({ type: "STORE_LOAD", check: { status: "checking" } });
      try {
        const detail = await backendGetStoreDetail(storeId);
        if (generation === detailGeneration.current) {
          dispatch({ type: "STORE_DETAIL", detail });
        }
      } catch (err) {
        if (generation === detailGeneration.current) {
          dispatch({ type: "STORE_LOAD", check: { status: "error", error: classifyIpcError(err) } });
        }
      }
    },
    [],
  );
  useEffect(() => {
    if (needsDetail && choice?.kind === "existing") {
      void loadDetail(choice.storeId);
    }
  }, [needsDetail, choice, loadDetail]);

  const order = stepOrder(state.mode);
  const index = order.indexOf(state.step);
  const onBack = index > 0 ? () => dispatch({ type: "BACK" }) : undefined;
  const common = { state, dispatch, onBack, onLater: onExit };

  switch (state.step) {
    case "intro":
      return (
        <IntroStep
          {...common}
          saved={saved}
          onStart={() => dispatch({ type: "NEXT" })}
          onResume={() => saved && dispatch({ type: "RESTORE", state: restoreState(saved, env.pingTimeZoneId) })}
          onRestart={() => {
            clearProgress();
            setSaved(null);
          }}
        />
      );
    case "server":
      return <ServerStep {...common} />;
    case "key":
      return <ApiKeyStep {...common} onDone={onExit} />;
    case "store":
      return <StoreStep {...common} env={env} />;
    case "pc":
      return <PcStep {...common} onRetryDetail={() => choice?.kind === "existing" && void loadDetail(choice.storeId)} />;
    case "devices":
      return <DevicesStep {...common} onDone={onExit} />;
    case "review":
      return <ReviewStep {...common} onRegister={() => void run()} />;
    case "commit":
      return <CommitStep {...common} runner={runner} onRetry={() => void run()} />;
    case "done":
      return <DoneStep {...common} verify={runner.verify} />;
  }
}
