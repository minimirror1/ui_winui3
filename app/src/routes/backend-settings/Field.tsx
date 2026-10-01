import type { ReactNode } from "react";

/** A `tk:SettingsCard`-style label/control row, shared by every Backend Settings section. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">{label}</span>
      {children}
    </div>
  );
}
