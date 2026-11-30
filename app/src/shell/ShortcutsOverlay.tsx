import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ShortcutKeys } from "@/components/ShortcutKeys";
import { hotkeyBlocked } from "./hotkeyGuard";
import { SHORTCUT_GROUPS, SHORTCUTS, type ShortcutGroup } from "./shortcuts";

/**
 * Global `?` (Shift+/) — the keyboard-shortcut overlay: every entry of `SHORTCUTS`, grouped by
 * where it works. Ignored while typing (including an IME composition) or while any dialog is open
 * (`hotkeyBlocked`). Esc closes it like any dialog; the shared `Dialog` puts focus back on whatever
 * was focused when `?` was pressed. Mounted once from `AppShell`, and from the detached serial-monitor
 * window with `groups` limited to what works there. Under a group heading an entry shows its
 * `shortLabelKey`, so the "Serial monitor: …" prefix is not repeated on every line.
 */
export function ShortcutsOverlay({ groups }: { groups?: ReadonlyArray<ShortcutGroup> }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "?" || event.ctrlKey || event.altKey || event.metaKey || hotkeyBlocked(event)) {
        return;
      }
      event.preventDefault();
      setOpen(true);
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <Dialog open={open} onOpenChange={setOpen} initialFocusRef={headingRef} size="md">
      <DialogHeader>
        <DialogTitle ref={headingRef} tabIndex={-1}>
          {t("Help_Shortcuts_Title")}
        </DialogTitle>
      </DialogHeader>
      <DialogBody className="space-y-3">
        {SHORTCUT_GROUPS.filter(({ group }) => !groups || groups.includes(group)).map(({ group, labelKey }) => (
          <section key={group} aria-labelledby={`shortcuts-group-${group}`}>
            <h3 id={`shortcuts-group-${group}`} className="mb-1 text-xs font-semibold text-muted-foreground">
              {t(labelKey)}
            </h3>
            <dl className="grid grid-cols-[minmax(5.5rem,auto)_1fr] gap-x-3 gap-y-1.5 text-sm">
              {SHORTCUTS.filter((shortcut) => shortcut.group === group).map(({ keys, joiner, labelKey, shortLabelKey }) => (
                <div key={labelKey} className="contents">
                  <dt className="flex items-start gap-0.5 whitespace-nowrap">
                    <ShortcutKeys keys={keys} joiner={joiner} />
                  </dt>
                  <dd>{t(shortLabelKey ?? labelKey)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </DialogBody>
      <DialogFooter>
        <Button onClick={() => setOpen(false)}>{t("Help_Close")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
