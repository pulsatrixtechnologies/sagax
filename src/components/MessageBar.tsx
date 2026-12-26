import { useId, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { MessageExtra } from "./BlockActions";
import { useUiCustomize } from "./ui-customize";
import { MessageHoverActions, MessageMenuItem, type HoverReactions } from "./MessageHoverActions";

export { MessageMenuItem };

/** The painted time. A message that leaves the time to its run's last one
 * keeps the line empty, except in Customize, where an item is never empty. */
function BarTime({ time, blank }: { time: string; blank: boolean }) {
  const { active } = useUiCustomize();
  return <span data-message-time data-time={blank && !active ? "\u00a0" : time} className="select-none px-1 text-[11px] leading-4 whitespace-nowrap text-ink-tertiary" />;
}

/** The quiet controls beside a 1:1 message: react, reply and "…" in a row
 * (MessageHoverActions.tsx, the reference design's tray, 2026-10-15), the time under
 * them. The "…" menu starts with the quick reactions, then Reply, Copy,
 * Copy request ID, then the entries passed as children (edit, regenerate,
 * pin), then the `view` entries (read aloud, raw markdown).
 *
 * Hover or keyboard focus on the message reveals it, touch screens always
 * show it. It always takes its room, shown or not, so the message never
 * moves. `visible` keeps it out while a mode the menu turned on needs to be
 * seen (raw markdown, a message being read aloud). */
export function MessageBar({
  side,
  time,
  copy,
  onReply,
  requestId,
  react,
  visible = false,
  beneath = false,
  beforeMore,
  persistent,
  timeAtRest = false,
  blankTime = false,
  children,
  view,
}: {
  side: "user" | "bot";
  time: string;
  /** The time stays in sight while the actions wait for the pointer. */
  timeAtRest?: boolean;
  /** Keep the time's line and draw nothing in it. */
  blankTime?: boolean;
  /** The message's text, when it has any to copy. */
  copy?: string;
  onReply?: () => void;
  /** What "Copy request ID" copies. */
  requestId?: string;
  react?: HoverReactions;
  visible?: boolean;
  /** Controls of a mode the person turned on, kept in the row. */
  persistent?: ReactNode;
  beneath?: boolean;
  beforeMore?: ReactNode;
  /** The menu's own entries, as MessageMenuItem. */
  children?: ReactNode;
  /** The entries that change how the message is shown (read aloud, raw
   * markdown), in the menu's last section. */
  view?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Pending messages have no request id yet. Keep their bars distinct across reorders.
  const pendingId = useId();
  const mirrored = side === "user";
  return (
    <div
      data-testid="message-actions"
      data-message-bar
      data-time-at-rest={timeAtRest ? "" : undefined}
      data-ui-id={`chat.message.actions:${requestId ?? pendingId}`}
      data-open={open ? "true" : undefined}
      className={cn(
        "relative flex shrink-0 select-none gap-0.5 pb-0.5",
        // its own line under the message (a layout's last reply, lot D3b)
        beneath ? "mt-1 basis-full flex-row items-center self-start" : "flex-col self-end",
        !beneath && (mirrored ? "items-end" : "items-start"),
        open || visible
          ? "opacity-100"
          : timeAtRest
            ? "*:data-hover-actions:opacity-0 focus-within:*:data-hover-actions:opacity-100 group-hover:*:data-hover-actions:opacity-100 group-focus-within:*:data-hover-actions:opacity-100 touch:*:data-hover-actions:opacity-100"
            : "opacity-0 focus-within:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100",
      )}
    >
      <MessageHoverActions side={side} onReply={onReply} copy={copy} requestId={requestId} react={react} beforeMore={beforeMore} persistent={persistent} onOpenChange={setOpen} view={view}>
        {children}
      </MessageHoverActions>
      {/* #10176: no tabular figures on the time: a static stamp does not
          jitter, and tabular digits put a digit's width around the colon. */}
      <MessageExtra id="time">
        <BarTime time={time} blank={blankTime} />
      </MessageExtra>
    </div>
  );
}
