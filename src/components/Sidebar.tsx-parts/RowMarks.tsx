// Marks of a sidebar conversation row. A layout whose rows are the name and the
// date (`conversationRows`, #9901) draws the date and leaves the engine mark,
// the title tag, the pin and the last message out.
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { lastSpokenLine } from "@/lib/receipts";
import { sidebarRowDate } from "@/lib/sidebar-row-date";
import type { Message } from "@/state/store";
import { InstanceProviderMark } from "../ProviderIcons";

/** Whether rows are the name and the date: a full row only, never the rail or the tight line. */
export function useNameDateRows(full: boolean): boolean {
  return useInterfaceLayout().conversationRows === "nameDate" && full;
}

// Every dated row, bot or room, ends the same way, so the dates share one edge:
// the unread dot's 16px after the name column, and, where the row's buttons
// stay on screen (touch, drawer), their room inside the row. With a pointer the
// buttons show in the date's place instead, so nothing moves.
/** The name column of a dated row. */
export const NAME_DATE_COLUMN = "mr-4 max-drawer:mr-0 touch:mr-0";
/** The row's own room for its buttons; two of them when threads show. */
export function nameDateRowPad(showThreads: boolean): string {
  return showThreads ? "max-drawer:pr-[64px] touch:pr-[64px]" : "max-drawer:pr-9 touch:pr-9";
}

/** The last spoken line's date, at the end of the name's line. */
export function RowDate({ messages, showThreads, hasActions }: { messages: Message[]; showThreads: boolean; hasActions: boolean }) {
  return <RowDateAt at={lastSpokenLine(messages)?.at} showThreads={showThreads} hasActions={hasActions} />;
}

/** The same mark for a row whose date is not a message's (a project, #11369). */
export function RowDateAt({ at, showThreads, hasActions }: { at: number | undefined; showThreads: boolean; hasActions: boolean }) {
  if (at === undefined) return null;
  return (
    <span
      data-sidebar-row-date=""
      className={cn(
        "ms-auto shrink-0 ps-1 text-end text-[12px] font-normal leading-4 text-sidebar-ink-secondary",
        // Keep the date in the accessible name while a button occupies its space.
        hasActions && "group-hover:opacity-0 group-focus-within:opacity-0 max-drawer:group-hover:opacity-100 max-drawer:group-focus-within:opacity-100 touch:group-hover:opacity-100 touch:group-focus-within:opacity-100",
        // wide enough for New thread and the "..." to take its place
        showThreads && "min-w-12",
      )}
    >
      {sidebarRowDate(at)}
    </span>
  );
}

/** The engine's mark after a bot's name. */
export function RowEngineMark({ model, instance }: { model: string; instance: Parameters<typeof InstanceProviderMark>[0]["instance"] }) {
  return (
    <span role="img" aria-label={model} title={model} className="inline-flex shrink-0 text-sidebar-ink-secondary">
      <InstanceProviderMark instance={instance} size={14} />
    </span>
  );
}
