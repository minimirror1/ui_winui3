import { createContext, useContext, useId, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** The tab strip: a row over one bottom border that the selected tab's underline sits on. */
export const tabListClassName = "flex gap-1 border-b border-[hsl(var(--border))]";

const TAB_BASE =
  "-mb-px border-b-2 px-3 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50";

/**
 * One tab's look, shared with `SectionTabs`' links (plain string constants: this file may export
 * only components and literals). The selected one is marked by a 2px underline and a heavier weight
 * as well as the foreground colour, so it does not rely on colour alone. `-mb-px` lays the
 * underline over the strip's border. Focus ring: the global `:focus-visible` rule.
 */
export const tabSelectedClassName = `${TAB_BASE} border-[hsl(var(--primary))] font-semibold text-[hsl(var(--foreground))]`;
export const tabUnselectedClassName = `${TAB_BASE} border-transparent font-medium text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]`;

interface TabsContextValue {
  value: string;
  onValueChange: (value: string) => void;
  idBase: string;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs() {
  const context = useContext(TabsContext);
  if (!context) throw new Error("Tab/TabList/TabPanel must be inside <Tabs>");
  return context;
}

const tabId = (idBase: string, value: string) => `${idBase}-tab-${value}`;
const panelId = (idBase: string, value: string) => `${idBase}-panel-${value}`;

/**
 * Controlled WAI-ARIA tabs (APG "Tabs with Automatic Activation"): the arrow keys, Home and End
 * move focus *and* selection together — fine here because every panel is cheap to render.
 * Left/Right wrap; disabled tabs are skipped (native `disabled`, so they cannot be clicked either).
 * Roving tabindex: only the selected tab is in the Tab order; Tab from it goes to the panel.
 *
 * Only the selected `TabPanel` is rendered, so only the selected tab carries `aria-controls`:
 * it is an IDREF, and pointing unselected tabs at panels that are not in the DOM would be invalid.
 */
export function Tabs<T extends string>({
  value,
  onValueChange,
  idBase,
  children,
}: {
  value: T;
  onValueChange: (value: T) => void;
  /** Prefix for the tab/panel ids; a generated one is used when omitted. */
  idBase?: string;
  children: ReactNode;
}) {
  const generated = useId();
  return (
    <TabsContext.Provider
      value={{
        value,
        onValueChange: onValueChange as (value: string) => void,
        idBase: idBase ?? generated,
      }}
    >
      {children}
    </TabsContext.Provider>
  );
}

export function TabList({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const { onValueChange } = useTabs();

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const tabs = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'),
    );
    const current = tabs.indexOf(event.target as HTMLButtonElement);
    if (current === -1) return;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = (current + 1) % tabs.length;
        break;
      case "ArrowLeft":
        next = (current - 1 + tabs.length) % tabs.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    tabs[next].focus();
    onValueChange(tabs[next].dataset.value as string);
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(tabListClassName, className)}
    >
      {children}
    </div>
  );
}

export function Tab({
  value,
  disabled,
  children,
}: {
  value: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { value: selectedValue, onValueChange, idBase } = useTabs();
  const selected = value === selectedValue;
  return (
    <button
      type="button"
      role="tab"
      id={tabId(idBase, value)}
      aria-selected={selected}
      aria-controls={selected ? panelId(idBase, value) : undefined}
      tabIndex={selected ? 0 : -1}
      disabled={disabled}
      data-value={value}
      onClick={() => onValueChange(value)}
      className={selected ? tabSelectedClassName : tabUnselectedClassName}
    >
      {children}
    </button>
  );
}

/** Rendered only while its tab is selected. */
export function TabPanel({
  value,
  className,
  children,
}: {
  value: string;
  className?: string;
  children: ReactNode;
}) {
  const { value: selectedValue, idBase } = useTabs();
  if (value !== selectedValue) return null;
  return (
    <div
      role="tabpanel"
      id={panelId(idBase, value)}
      aria-labelledby={tabId(idBase, value)}
      tabIndex={0}
      className={className}
    >
      {children}
    </div>
  );
}
