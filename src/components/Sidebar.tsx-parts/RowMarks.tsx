// Marks of a sidebar conversation row. A layout whose rows are the name and the
// date (`conversationRows`, #9901) draws the date and leaves the engine mark,
// the title tag, the pin and the last message out.
import { useInterfaceLayout } from "@/lib/interface-layout";
import { lastSpokenLine } from "@/lib/receipts";
import { sidebarRowDate } from "@/lib/sidebar-row-date";
import type { Message } from "@/state/store";
import { InstanceProviderMark } from "../ProviderIcons";

/** Whether rows are the name and the date: a full row only, never the rail or the tight line. */
export function useNameDateRows(full: boolean): boolean {
  return useInterfaceLayout().conversationRows === "nameDate" && full;
}

/** The last spoken line's date, at the end of the name's line. */
export function RowDate({ messages }: { messages: Message[] }) {
  const at = lastSpokenLine(messages)?.at;
  if (at === undefined) return null;
  return <span data-sidebar-row-date="" className="ms-auto shrink-0 ps-1 text-[12px] font-normal leading-4 text-sidebar-ink-secondary">{sidebarRowDate(at)}</span>;
}

/** The engine's mark after a bot's name. */
export function RowEngineMark({ model, instance }: { model: string; instance: Parameters<typeof InstanceProviderMark>[0]["instance"] }) {
  return (
    <span role="img" aria-label={model} title={model} className="inline-flex shrink-0 text-sidebar-ink-secondary">
      <InstanceProviderMark instance={instance} size={14} />
    </span>
  );
}
