import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { TroubleshootLink } from "@/components/TroubleshootLink";
import { cn } from "@/lib/cn";
import { useLineClampOverflow } from "@/lib/useLineClampOverflow";
import { troubleshootingForConnectError } from "@/manual/troubleshootingLinks";
import { useConnectionStore, type ConnectArgs } from "@/stores/connectionStore";
import { announceConnected } from "./connectFeedback";
import { connectErrorHint, connectErrorTitle } from "./connectErrorText";

/**
 * The one place a failed connect is explained — shared by `shell/ConnectionPanel.tsx` and
 * `routes/settings/ConnectionSection.tsx`. Plain cause + next step, the two recovery actions
 * (re-scan ports, retry with the same settings), and the raw backend text folded under 자세히.
 * `serialConnect` does not toast, so this is the only copy of the message.
 */
export function ConnectErrorBlock({
  className,
  onConnected,
}: {
  className?: string;
  /** Called after a successful 다시 연결 (e.g. the panel records the port as recent). */
  onConnected?: (args: ConnectArgs) => void;
}) {
  const { t } = useTranslation();
  const error = useConnectionStore((state) => state.error);
  const lastConnect = useConnectionStore((state) => state.lastConnect);
  const connecting = useConnectionStore((state) => state.connecting);
  const refreshPorts = useConnectionStore((state) => state.refreshPorts);
  const retryConnect = useConnectionStore((state) => state.retryConnect);
  const [refreshing, setRefreshing] = useState(false);
  // Expansion is remembered per error identity, so a different failure starts collapsed while
  // re-renders of the same one (busy flags, an equal new object) keep it open.
  const identity = error ? `${error.kind}|${error.key}|${error.detail}` : null;
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = identity !== null && expandedFor === identity;
  const hintRef = useRef<HTMLParagraphElement>(null);
  const hintId = useId();
  const hint = error ? connectErrorHint(error, t) : "";
  const clamped = useLineClampOverflow(hintRef, [hint, expanded]);

  if (!error) {
    return null;
  }

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshPorts();
    } finally {
      setRefreshing(false);
    }
  };

  const handleRetry = async () => {
    const args = lastConnect;
    const next = await retryConnect();
    if (next && args) {
      announceConnected(next, args.port);
      onConnected?.(args);
    }
  };

  const showActions = error.operation === "connect" && lastConnect !== null;

  return (
    <div
      role="alert"
      className={cn("space-y-2 rounded-md border border-[var(--conn-critical)] p-2 text-xs", className)}
    >
      <p className="font-semibold text-[var(--conn-critical)]">
        {connectErrorTitle(error, lastConnect, t)}
      </p>
      {/* Clamp is visual only: the whole hint stays in the DOM for screen readers. */}
      <p ref={hintRef} id={hintId} className={cn(!expanded && "line-clamp-2")}>
        {hint}
      </p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {(clamped || expanded) && (
          <Button
            variant="link"
            size="inline"
            className="text-xs"
            aria-expanded={expanded}
            aria-controls={hintId}
            onClick={() => setExpandedFor(expanded ? null : identity)}
          >
            {t(expanded ? "Toast_ShowLess" : "Toast_ShowMore")}
          </Button>
        )}
        <TroubleshootLink link={troubleshootingForConnectError(error)} />
      </div>
      {showActions && (
        <div className="flex flex-nowrap gap-1.5">
          <Button
            variant="outline"
            size="xs"
            onClick={() => void handleRefresh()}
            disabled={refreshing || connecting}
            aria-busy={refreshing}
          >
            {t("ConnectError_RefreshPorts")}
          </Button>
          <Button
            size="xs"
            onClick={() => void handleRetry()}
            disabled={connecting || refreshing}
            aria-busy={connecting}
          >
            {t("ConnectError_Retry")}
          </Button>
        </div>
      )}
      <Disclosure summary={t("ConnectError_Details")} className="text-xs">
        <p className="mt-1 break-all font-mono text-muted-foreground">{error.detail}</p>
      </Disclosure>
    </div>
  );
}
