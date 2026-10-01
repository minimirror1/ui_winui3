import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, X } from "lucide-react";
import { getAppVersion } from "@/ipc/app";

/** Custom titlebar required because `tauri.conf.json` sets `decorations: false`. */
export function TitleBar() {
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    getAppVersion().then(setVersion).catch(() => setVersion("?"));
  }, []);

  const win = getCurrentWindow();

  return (
    <header
      data-tauri-drag-region
      className="flex h-9 shrink-0 items-center justify-between border-b border-[hsl(var(--border))] px-3 text-sm"
    >
      <div data-tauri-drag-region className="flex items-center gap-2">
        <span className="font-medium">Animatronics Control Center</span>
        <span className="text-xs opacity-60">v{version}</span>
      </div>
      <div className="flex items-center gap-1">
        <button
          aria-label="Minimize"
          onClick={() => win.minimize()}
          className="rounded p-1 hover:bg-black/10"
        >
          <Minus size={14} />
        </button>
        <button
          aria-label="Maximize"
          onClick={() => win.toggleMaximize()}
          className="rounded p-1 hover:bg-black/10"
        >
          <Square size={12} />
        </button>
        <button
          aria-label="Close"
          onClick={() => win.close()}
          className="rounded p-1 hover:bg-red-500 hover:text-white"
        >
          <X size={14} />
        </button>
      </div>
    </header>
  );
}
