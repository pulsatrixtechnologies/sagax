// The tray's selection tick, on its own so screens outside the Inbox tray
// (the kept files picker) can draw it without pulling the deferred tray in.
import { Check } from "lucide-react";

import { cn } from "@/lib/cn";

export function TrayTick({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      data-inbox-tick=""
      onClick={(event) => { event.stopPropagation(); onToggle(); }}
      className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        checked ? "border-accent bg-accent text-accent-ink" : "border-ink-tertiary bg-transparent")}
    >
      {checked && <Check size={12} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}