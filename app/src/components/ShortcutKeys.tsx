import { Kbd } from "@/components/ui/kbd";
import type { Shortcut } from "@/shell/shortcuts";

/** One shortcut's key caps, joined by `+` (a chord) or `/` (alternatives) — see `shell/shortcuts.ts`. */
export function ShortcutKeys({ keys, joiner = "+" }: Pick<Shortcut, "keys" | "joiner">) {
  return (
    <>
      {keys.map((key, index) => (
        <span key={key} className="inline-flex items-center gap-0.5">
          {index > 0 && <span aria-hidden="true">{joiner}</span>}
          <Kbd>{key}</Kbd>
        </span>
      ))}
    </>
  );
}
