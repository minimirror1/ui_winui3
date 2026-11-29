import { cn } from "@/lib/cn";

export interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
}

/**
 * Port of WinUI `ToggleSwitch` — minimal shadcn-style switch, no Radix dep.
 *
 * 24×44 px (WCAG 2.5.8 target). The off track is `--switch-off`, not `--border` (1.27:1 on the page);
 * the white thumb clears 3:1 on both tracks (`test/theme-contrast.test.ts`). The focus ring is the
 * global `:focus-visible` rule in `app.css`. Disabled uses the native attribute (out of the tab order,
 * an inactive control under WCAG 1.4.11); the label beside it is not dimmed.
 */
export function Switch({ checked, onCheckedChange, disabled, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-[hsl(var(--primary))]" : "bg-[hsl(var(--switch-off))]",
      )}
      {...rest}
    >
      <span
        className={cn(
          "absolute left-0 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-[22px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
