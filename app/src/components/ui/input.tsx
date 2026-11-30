import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

/** Port of WinUI `NumberBox`/`TextBox` — a plain `<input>` styled to match. */
export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        "h-9 rounded-md border border-input-border bg-transparent px-2 text-sm",
        // Greys at full opacity like a disabled Select (t19-c11b): the half-faded value and placeholder went under
        // 4.5:1. The placeholder steps back from the value with a lighter --muted-foreground.
        "disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:placeholder:text-muted-foreground/80",
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = "Input";
