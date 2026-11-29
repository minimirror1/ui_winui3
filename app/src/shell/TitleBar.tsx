import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { GripVertical, Minus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAppVersion } from "@/ipc/app";
import { cn } from "@/lib/cn";
import { useConnectionStore } from "@/stores/connectionStore";
import { useDeviceStore } from "@/stores/deviceStore";
import { ConnectionPanel } from "./ConnectionPanel";
import { connectErrorHint, connectErrorTitle } from "./connectErrorText";
import { ServerChip } from "./ServerChip";
import { StopAllButton } from "./StopAllButton";
import { TimeSyncBadge } from "./TimeSyncBadge";

/**
 * Custom titlebar required because `tauri.conf.json` sets `decorations: false`.
 *
 * The whole bar is one drag region: `data-tauri-drag-region="deep"` (Tauri 2.12's `drag.js`) makes
 * every descendant a drag handle except clickable elements (`<button>`, links, form controls…),
 * which block it themselves — so the title, the empty space and the status text drag the window and
 * double-click toggles maximize, while the chips and caption buttons stay plain buttons. A bare
 * `data-tauri-drag-region` only matches the element that is itself under the cursor, which left the
 * flex-1 status area and the title text undraggable; and a bare attribute on an *intermediate*
 * wrapper would block the deep walk for its children, so none is set below the header. Anything
 * non-clickable that must not drag (a popover panel) opts out with `data-tauri-drag-region="false"`.
 *
 * The release-notes and manual buttons and the close button leave the current page (or the app), so they go through
 * the shell's `guardLeave`: over unpushed operating-hours edits they ask first. Alt+F4 and the taskbar's close are
 * not asked about: `lib.rs`'s `CloseRequested` handler stops the backend services as soon as a close is requested,
 * so an `onCloseRequested` that cancelled would leave the window open with them stopped.
 */
export function TitleBar({ guardLeave }: { guardLeave: (leave: () => void) => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [version, setVersion] = useState<string | null>(null);
  const status = useConnectionStore((state) => state.status);
  const error = useConnectionStore((state) => state.error);
  const lastConnect = useConnectionStore((state) => state.lastConnect);
  const order = useDeviceStore((state) => state.order);
  const devices = useDeviceStore((state) => state.devices);

  useEffect(() => {
    getAppVersion()
      .then(setVersion)
      .catch(() => setVersion(null));
  }, []);

  const responding = order.filter((id) => devices[id]?.isConnected === true).length;
  const errorCount = order.filter((id) => devices[id]?.hasError === true).length;

  return (
    <header
      data-tauri-drag-region="deep"
      className="flex min-h-9 shrink-0 items-center justify-between gap-3 border-b border-border px-3 py-1 text-sm"
    >
      <div className="flex items-center gap-2">
        {/* Plain span, not a control: it inherits the bar's deep drag region, so it drags too. The
            label is dropped below `xl` (default window width) where the status chips need the room;
            the tooltip stays. */}
        <span
          data-testid="titlebar-drag-handle"
          title={t("TitleBar_DragHint")}
          className="flex cursor-move items-center gap-1 text-xs text-muted-foreground"
        >
          <GripVertical aria-hidden="true" data-testid="titlebar-grip" size={14} />
          <span className="hidden xl:inline">{t("TitleBar_DragLabel")}</span>
        </span>
        <span className="font-medium">{t("App_Title")}</span>
        <Button size="xs" onClick={() => guardLeave(() => navigate("/release-notes"))}>
          {version ? `v${version}` : t("TitleBar_DevBuild")}
        </Button>
        <Button variant="outline" size="xs" onClick={() => guardLeave(() => navigate("/manual"))}>
          {t("TitleBar_Manual")}
        </Button>
      </div>

      <div
        data-testid="operator-status-bar"
        className={cn("flex flex-1 items-center justify-end gap-3 text-xs", !status.connected && "status-offline")}
        style={!status.connected ? { color: "var(--status-offline)" } : undefined}
      >
        <ConnectionPanel />
        {error && (
          <span
            data-testid="connection-error"
            title={connectErrorHint(error, t)}
            className="text-[var(--conn-critical)]"
          >
            {connectErrorTitle(error, lastConnect, t)}
          </span>
        )}
        <span>{t("StatusBar_Devices", { responding, total: order.length })}</span>
        <span className={cn(errorCount > 0 && "text-[var(--conn-critical)]")}>
          {t("StatusBar_Errors", { count: errorCount })}
        </span>
        <ServerChip />
        <TimeSyncBadge />
        <StopAllButton />
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={t("TitleBar_Minimize")}
          onClick={() => getCurrentWindow().minimize()}
          className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--titlebar-caption-hover)]"
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          aria-label={t("TitleBar_Maximize")}
          onClick={() => getCurrentWindow().toggleMaximize()}
          className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--titlebar-caption-hover)]"
        >
          <Square size={12} />
        </button>
        <button
          type="button"
          aria-label={t("TitleBar_Close")}
          onClick={() => guardLeave(() => void getCurrentWindow().close())}
          className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--titlebar-close-hover)] hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
    </header>
  );
}
