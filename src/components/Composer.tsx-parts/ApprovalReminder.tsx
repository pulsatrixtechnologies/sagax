import { CornerLeftUp } from "lucide-react";
import { t } from "@/lib/i18n";
import { useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { createPortal } from "react-dom";
import { approvalSurfaceKey, useApprovalLocations, useApprovalSurface } from "@/lib/approval-visibility";
import { pinnedWaitingFace } from "@/lib/waiting-card-face";
import { useStoreDispatch } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { groupWaitingCards } from "../../../shared/waiting-items";
import { InlineApproval } from "../InlineApproval";
import { WaitingCardFold } from "../WaitingCardFold";
import type { PinnedWaiting } from "./PinnedWaitingCard";

export function ApprovalReminder({ pinned, threadId, storeBots, nameFor, groupId, onCancelTurn }: {
  pinned: PinnedWaiting;
  threadId: string;
  storeBots: readonly Bot[];
  nameFor: (item: PinnedWaiting["approvalItems"][number]) => string;
  groupId?: string;
  onCancelTurn: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const items = new Map(pinned.approvalItems.map((item) => [approvalSurfaceKey(item.pending.message, item.pending.threadId ?? item.item.threadId), item]));
  useApprovalSurface(ref, [...items.keys()], true);
  const { locations, destinations, jumps } = useApprovalLocations();
  const dispatch = useStoreDispatch();
  const source = ref.current;
  const fallback = source ? [...items].filter(([key]) => {
    const location = locations.get(key);
    return location?.fallback && location.element === source;
  }) : [];
  const destination = source && destinations.get(source);
  // One surface whenever the copy floats over the transcript: in the rescue
  // (the composer covered) or in the strip that waits above the dock. Only
  // a sheet that took the copy keeps the pill and the card apart.
  const oneSurface = Boolean(source && (!destination || destination.floating));
  const target = fallback.map(([key]) => jumps.get(key)).find(Boolean);
  const stop = (event: ReactMouseEvent) => event.stopPropagation();
  const jump = () => {
    if (!target?.isConnected || target.closest('[inert], [aria-hidden="true"]')) return;
    (target.querySelector("[data-approval-buttons]") ?? target).scrollIntoView({ block: "center" });
    target.focus({ preventScroll: true });
  };
  const reminder = oneSurface
    ? /* #8631: over the transcript the chip is the header of the one
        surface below it, not a pill of its own over the text. */
      <button type="button" data-approval-reminder="" onClick={jump}
        className="flex min-h-8 w-full items-center gap-1.5 bg-control/60 px-3.5 py-1.5 text-start text-[12px] text-ink-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-inset">
        <CornerLeftUp size={13} aria-hidden="true" />
        {t("approval.card.reviewPending")}
      </button>
    : target && (
      <button type="button" data-approval-reminder="" onClick={jump} className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-composer px-3 text-[12px] text-ink-secondary ring-1 ring-composer-ring hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
        <CornerLeftUp size={13} aria-hidden="true" />
        {t("approval.card.reviewPending")}
      </button>
    );
  const cards = (source && fallback.length > 0) ? (
    <div data-approval-fallback="" className={oneSurface
      ? "pointer-events-auto flex w-fit max-w-full flex-col overflow-hidden rounded-3xl menu-edge bg-composer"
      : "pointer-events-auto mb-2 flex max-h-[min(55dvh,32rem)] flex-col items-start gap-2 overflow-auto overscroll-contain p-1"}
      onClick={stop}>
      {reminder}
      <div className={oneSurface ? "flex max-h-[min(55dvh,32rem)] w-full max-w-[28rem] flex-col items-start gap-2 overflow-auto overscroll-contain p-1.5" : "contents"}>
      {groupWaitingCards(fallback.map(([, item]) => item), pinnedWaitingFace).map((group) => {
        const draw = (item: typeof group.visible) => {
          const { pending } = item;
          const botId = pending.message.from?.botId ?? item.item.botId;
          const bot = storeBots.find((candidate) => candidate.id === botId);
          const askedIn = pending.threadId ?? item.item.threadId;
          const cancel = askedIn === threadId ? onCancelTurn : () => {
            if (groupId) dispatch({ type: "interruptGroup", groupId, threadId: askedIn });
            else if (botId && pending.parallelTitle !== undefined) dispatch({ type: "stopParallelTask", botId, threadId: askedIn });
            else if (botId) dispatch({ type: "interrupt", botId, threadId: askedIn });
          };
          return (
            <InlineApproval key={item.key} pending={pending} threadId={askedIn} bot={bot} askerName={nameFor(item)}
              fallback={{ cancel, source }} embedded={oneSurface} />
          );
        };
        const head = group.visible.key;
        const expanded = openGroups.has(head);
        return (
          <div key={head} data-waiting-group={head}>
            {draw(group.visible)}
            <WaitingCardFold count={group.folded.length} open={expanded} onToggle={() => {
              setOpenGroups((was) => {
                const next = new Set(was);
                if (next.has(head)) next.delete(head);
                else next.add(head);
                return next;
              });
            }}>
              {group.folded.map((item) => <div key={item.key} data-waiting-folded="">{draw(item)}</div>)}
            </WaitingCardFold>
          </div>
        );
      })}
      </div>
    </div>
  ) : null;
  return (
    <div ref={ref} className="contents">
      {destination && cards ? createPortal(destination.floating
        ? <div data-approval-rescue="" className="pointer-events-none absolute inset-x-4 bottom-4 z-[49]">{cards}</div>
        : cards, destination.node) : cards}
    </div>
  );
}
