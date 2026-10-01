import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "@/i18n";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Wraps the routed shell content only (`shell/AppShell.tsx`'s `<Outlet/>`) — the title bar and
 * nav rail stay mounted outside it, so a crash in one route still leaves the user able to
 * navigate elsewhere. No WinUI equivalent exists (`docs/migration-status.md` §5 "전역 에러
 * 안전망" / §8 "전역 panic / 에러 수집"); this only catches errors thrown during React render —
 * `shell/useGlobalErrorHooks.ts` (Phase 22) covers `window.onerror`/`unhandledrejection`, and
 * the Rust panic hook (`src-tauri/src/panic_hook.rs`, Phase 21) covers the backend half.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Unhandled error in routed content", error, info);
  }

  handleReset = (): void => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center"
      >
        <p className="text-sm font-semibold">{i18n.t("ErrorBoundary_Title")}</p>
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{error.message}</p>
        <button
          type="button"
          onClick={this.handleReset}
          className="rounded-md border border-[hsl(var(--border))] px-3 py-1.5 text-sm hover:bg-[hsl(var(--muted))]"
        >
          {i18n.t("ErrorBoundary_RetryButton")}
        </button>
      </div>
    );
  }
}
