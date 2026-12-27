// The words of the sidebar's account button (SidebarProfileMenu.tsx): the
// points' slot, and Claude's one quiet line (#10941).
import { ChevronDown, Trophy } from "lucide-react";

/** The trophy and the points under the person's name (#4586). The account
 * button cannot hold a second button, so inside it this is only the
 * invisible slot that keeps the room; the real control is `GamertagButton`,
 * a native button laid over the slot outside the account button. */
export function GamertagSlot({ points, size, slotRef, trophy = true }: { points: string; size: number; trophy?: boolean; slotRef: (node: HTMLSpanElement | null) => void }) {
  return (
    <span ref={slotRef} data-gamertag-slot="" aria-hidden="true" className="achievement-gamertag invisible shrink-0 hover:!bg-transparent" data-footer="">
      {trophy && <Trophy size={size} strokeWidth={2.4} />}
      <span>{points}</span>
    </span>
  );
}

/** One line: the name, the points when there are any, a chevron. */
export function AccountLine({ name, points, slotRef, trophy = true }: { name: string; points: string | null; trophy?: boolean; slotRef: (node: HTMLSpanElement | null) => void }) {
  return (
    <span data-account-pill-line="" className="flex min-w-0 flex-1 items-center gap-1.5 text-[14px] leading-5 text-sidebar-ink">
      <span data-account-pill-name="" className="min-w-0 truncate">{name}</span>
      {points && <>
        <span aria-hidden="true" className="-mr-1 text-sidebar-ink-secondary">·</span>
        <GamertagSlot points={points} size={12} slotRef={slotRef} trophy={trophy} />
      </>}
      <ChevronDown size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-sidebar-ink-secondary" />
    </span>
  );
}
