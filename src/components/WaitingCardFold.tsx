// The fold under a waiting card that asks the same thing as a newer one.
// The likeness rule lives in shared/waiting-card-groups.ts. This is only
// the control every list uses, so no list draws its own.
import { ChevronDown, ChevronUp } from "lucide-react";
import type { ReactNode } from "react";

import { t } from "@/lib/i18n";

export function WaitingCardFold({ count, open, onToggle, className, children }: {
  count: number;
  open: boolean;
  onToggle: () => void;
  /** the line's own look, where a list has one (the Inbox tray) */
  className?: string;
  children?: ReactNode;
}) {
  if (count <= 0) return null;
  const label = open
    ? t("waitingGroup.hide")
    : count === 1
      ? t("waitingGroup.showOne")
      : t("waitingGroup.showMany", { n: count });
  return (
    <div data-waiting-group-fold="">
      <button
        type="button"
        data-waiting-group-toggle=""
        aria-expanded={open}
        onClick={onToggle}
        className={className ?? "flex w-full items-center gap-1.5 border-t border-hairline/40 px-3 py-1.5 text-start text-[12px] text-ink-secondary hover:bg-control"}
      >
        {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
        {label}
      </button>
      {open ? children : null}
    </div>
  );
}
