import type { FutureConfig } from "react-router-dom";

/**
 * v7 future flags for the app's component routers (the `HashRouter` in App.tsx and every test
 * `MemoryRouter`). Only these two apply to component routers in react-router 6.30.x; the other
 * v7 flags are data-router-only (dependency-upgrade-plan step 4a).
 */
export const ROUTER_FUTURE: Partial<FutureConfig> = { v7_startTransition: true, v7_relativeSplatPath: true };
