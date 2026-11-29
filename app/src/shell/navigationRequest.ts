import { create } from "zustand";

export interface NavigationRequest {
  to: string;
  /** Handed to the route as `location.state` (e.g. `{ openScan: true }` for the dashboard). */
  state?: unknown;
}

interface NavigationRequestState {
  request: NavigationRequest | null;
  requestNavigation: (to: string, state?: unknown) => void;
  /** Takes the pending request (if any) and clears it, so it is acted on once. */
  take: () => NavigationRequest | null;
}

/**
 * Lets code outside the router — a toast action, a startup notice — go to a route. `AppShell`
 * picks the request up and navigates through its leave guard, so unsaved operating-hours edits
 * still ask first.
 */
export const useNavigationRequestStore = create<NavigationRequestState>((set, get) => ({
  request: null,
  requestNavigation: (to, state) => set({ request: { to, state } }),
  take: () => {
    const request = get().request;
    if (request) {
      set({ request: null });
    }
    return request;
  },
}));

export function requestNavigation(to: string, state?: unknown): void {
  useNavigationRequestStore.getState().requestNavigation(to, state);
}
