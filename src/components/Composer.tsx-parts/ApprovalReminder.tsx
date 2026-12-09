import { CornerLeftUp } from "lucide-react";
import { useRef } from "react";
import { useApprovalLocations, useApprovalSurface } from "@/lib/approval-visibility";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { InlineApproval } from "../InlineApproval";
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
  const ids = pinned.approvalItems.map(({ pending }) => pending.message.id);
  useApprovalSurface(ref, ids, true);
  const { locations, composers } = useApprovalLocations();
  const dispatch = useStoreDispatch();
  const fallback = pinned.approvalItems.filter(({ pending }) => {
    const location = locations.get(pending.message.id);
    return location?.fallback && location.element === ref.current;
  });
  const target = ids.filter((id) => composers.get(id) === ref.current).map((id) => locations.get(id))
    .find((location) => location && !location.fallback && !location.visible);
  return (
    <div ref={ref} className="contents">
      {target && (
        <button type="button" onClick={() => {
          if (!target.element.isConnected || target.element.closest("[inert]")) return;
          target.element.scrollIntoView({ block: "center" });
          target.element.focus({ preventScroll: true });
        }} data-approval-reminder=""
          className="mb-2 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-composer px-3 text-[12px] text-ink-secondary ring-1 ring-composer-ring hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
          <CornerLeftUp size={13} aria-hidden="true" />
          {t("approval.card.reviewPending")}
        </button>
      )}
      {fallback.length > 0 && (
        <div data-approval-fallback="" className="mb-2 flex max-h-[min(55dvh,32rem)] flex-col items-start gap-2 overflow-auto overscroll-contain p-1">
          {fallback.map((item) => {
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
                fallback={{ cancel, decided: () => pinned.answered(item.key), failed: () => pinned.answerFailed(item.key) }} />
            );
          })}
        </div>
      )}
    </div>
  );
}
