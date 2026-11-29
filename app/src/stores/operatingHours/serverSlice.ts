import { opsLoadFromServer, opsPushToServer } from "@/ipc/operatingHours";
import { isLatestServerLoad, leftSince, nextServerLoadSeq } from "./guards";
import { applyScheduleToServerDays, messageOf, sameServerDays, savedServerDays, toDayDtos } from "./rows";
import { selectHasInvalidDays, selectServerEditLocked } from "./selectors";
import type { OperatingHoursState, OpsServerDay, OpsSlice } from "./types";

/** The rows "undo" can step back through; older steps fall off past this many. */
export const OPS_EDIT_HISTORY_LIMIT = 50;

/**
 * The state change for an edit that replaces `serverDays` with `next`: the rows before it go on the
 * undo history unless `group` matches the edit just before (a time input fires once per segment it
 * changes, and those keystrokes are one edit to the operator). An edit that changes nothing is no step.
 */
function recordServerEdit(
  state: Pick<OperatingHoursState, "serverDays" | "serverEditHistory" | "serverEditGroup">,
  next: OpsServerDay[],
  group: string | null,
): Partial<OperatingHoursState> {
  if (sameServerDays(state.serverDays, next)) {
    return {};
  }
  const coalesce = group !== null && group === state.serverEditGroup && state.serverEditHistory.length > 0;
  return {
    serverDays: next,
    serverEditGroup: group,
    serverEditHistory: coalesce
      ? state.serverEditHistory
      : [...state.serverEditHistory, state.serverDays].slice(-OPS_EDIT_HISTORY_LIMIT),
  };
}

/** What a load or save that replaced the rows does to the undo history: there is nothing to undo into. */
const clearedEditHistory = { serverEditHistory: [] as OpsServerDay[][], serverEditGroup: null as string | null };

/** The server pane: load from / save to the server, and the row edits with their undo history. */
export const createServerSlice: OpsSlice<
  | "loadFromServer"
  | "pushToServer"
  | "setServerDay"
  | "setServerDays"
  | "setServerTimeFieldBad"
  | "undoServerEdit"
  | "discardServerEdits"
  | "revertServerDay"
> = (set, get) => ({
  loadFromServer: async () => {
    const left = leftSince();
    const loadSeq = nextServerLoadSeq();
    const isStale = () => left() || !isLatestServerLoad(loadSeq);
    set({ loadStatus: "loading", serverSavedAt: null });
    try {
      const result = await opsLoadFromServer();
      if (isStale()) {
        return;
      }
      if (!result.success || !result.schedule) {
        set({ loadStatus: "error", serverStatusMessage: result.message, serverStatusCode: result.code ?? null });
        return;
      }
      set({
        loadStatus: "loaded",
        isFromCache: result.fromCache,
        serverStatusMessage: result.message,
        serverStatusCode: result.code ?? null,
        serverDays: applyScheduleToServerDays(result.schedule.days),
        schedule: result.schedule,
        storeId: result.schedule.storeId,
        ...clearedEditHistory,
      });
      get().refreshDeviceDiffs();
    } catch (error) {
      if (isStale()) {
        return;
      }
      set({ loadStatus: "error", serverStatusMessage: messageOf(error), serverStatusCode: null });
    }
  },

  pushToServer: async () => {
    // The same line as the disabled "서버로 전송" button: a row that opens and closes at the same
    // minute would be saved as a closed day, not the one the screen shows, and overnight or
    // out-of-range hours are refused (`isInvalidDay`).
    if (selectHasInvalidDays(get())) {
      return;
    }
    const left = leftSince();
    set({ pushing: true });
    try {
      const result = await opsPushToServer(toDayDtos(get().serverDays));
      if (left()) {
        return;
      }
      if (!result.success || !result.schedule) {
        set({
          pushing: false,
          serverSavedAt: null,
          loadStatus: "error",
          serverStatusMessage: result.message,
          serverStatusCode: result.code ?? null,
        });
        return;
      }
      set({
        pushing: false,
        serverSavedAt: Date.now(),
        loadStatus: "loaded",
        isFromCache: result.fromCache,
        serverStatusMessage: result.message,
        serverStatusCode: result.code ?? null,
        serverDays: applyScheduleToServerDays(result.schedule.days),
        schedule: result.schedule,
        storeId: result.schedule.storeId,
        ...clearedEditHistory,
      });
      get().refreshDeviceDiffs();
    } catch (error) {
      if (left()) {
        return;
      }
      set({ pushing: false, serverSavedAt: null, loadStatus: "error", serverStatusMessage: messageOf(error), serverStatusCode: null });
    }
  },

  // Every edit re-judges the device rows: they are compared with what a send would write now, not
  // with the last load (WinUI only refreshed on load/save — an intended difference).
  setServerDay: (dayKey, patch) => {
    // Only time edits group: a switch flip is one deliberate step, and two flips grouped would undo to
    // where the rows already are.
    const group = "isClosed" in patch ? null : `${dayKey}:${Object.keys(patch).sort().join(",")}`;
    set((state) =>
      recordServerEdit(
        state,
        state.serverDays.map((day) => (day.dayKey === dayKey ? { ...day, ...patch } : day)),
        group,
      ),
    );
    get().refreshDeviceDiffs();
  },

  setServerDays: (dayKeys, patch) => {
    // Each apply is its own step, even with the same days and fields as the one before.
    set((state) =>
      recordServerEdit(
        state,
        state.serverDays.map((day) => (dayKeys.includes(day.dayKey) ? { ...day, ...patch } : day)),
        null,
      ),
    );
    get().refreshDeviceDiffs();
  },

  setServerTimeFieldBad: (field, bad) =>
    set((state) => {
      const others = state.serverBadTimeFields.filter((f) => f !== field);
      return { serverBadTimeFields: bad ? [...others, field] : others };
    }),

  undoServerEdit: () => {
    const state = get();
    if (selectServerEditLocked(state) !== null || state.serverEditHistory.length === 0) {
      return;
    }
    set({
      serverDays: state.serverEditHistory[state.serverEditHistory.length - 1],
      serverEditHistory: state.serverEditHistory.slice(0, -1),
      serverEditGroup: null,
    });
    get().refreshDeviceDiffs();
  },

  discardServerEdits: () => {
    if (selectServerEditLocked(get()) !== null) {
      return;
    }
    set((state) => recordServerEdit(state, savedServerDays(state), null));
    get().refreshDeviceDiffs();
  },

  revertServerDay: (dayKey) => {
    if (selectServerEditLocked(get()) !== null) {
      return;
    }
    set((state) => {
      const saved = savedServerDays(state).find((day) => day.dayKey === dayKey);
      if (!saved) {
        return {};
      }
      return recordServerEdit(
        state,
        state.serverDays.map((day) => (day.dayKey === dayKey ? saved : day)),
        null,
      );
    });
    get().refreshDeviceDiffs();
  },
});
