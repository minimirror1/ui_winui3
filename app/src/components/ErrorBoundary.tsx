import { Component, type ErrorInfo, type ReactNode } from "react";
import i18n from "@/i18n";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** A change (e.g. the route path) clears a caught error, so navigating away recovers without a retry click. */
  resetKey?: unknown;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Wraps the routed shell content only (`shell/AppShell.tsx`'s `<Outlet/>`) — the title bar and
 * nav rail stay mounted outside it, so a crash in one route still leaves the user able to
 * navigate elsewhere, and `resetKey` (the pathname) clears the error when they do. No WinUI
 * equivalent exists (`docs/migration-status.md` §5 "전역 에러 안전망" / §8 "전역 panic / 에러
 * 수집"); this only catches errors thrown during React render —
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

  componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.error && !Object.is(prevProps.resetKey, this.props.resetKey)) {
      this.setState({ error: null });
    }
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
        <p className="text-xs text-[hsl(var(--muted-foreground))]">{i18n.t("ErrorBoundary_Hint")}</p>
        <Button onClick={this.handleReset}>{i18n.t("ErrorBoundary_RetryButton")}</Button>
        <Disclosure summary={i18n.t("ErrorBoundary_Details")} className="max-w-md text-xs">
          <p className="mt-1 break-all font-mono text-xs text-[hsl(var(--muted-foreground))]">
            {error.message}
          </p>
        </Disclosure>
      </div>
    );
  }
}
