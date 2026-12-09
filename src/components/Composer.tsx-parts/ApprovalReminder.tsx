import { CornerLeftUp } from "lucide-react";
import { useTranscriptApprovals } from "@/lib/approval-visibility";
import { t } from "@/lib/i18n";
import { useStoreDispatch } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { InlineApproval } from "../InlineApproval";
import type { Pending } from "../PendingApproval";
import type { PinnedWaiting } from "./PinnedWaitingCard";

export function ApprovalReminder({ pinned, threadId, botFor, nameFor, groupId, onCancelTurn }: {
  pinned: PinnedWaiting;
  threadId: string;
  botFor: (pending: Pending) => Bot | undefined;
  nameFor: (item: PinnedWaiting["approvalItems"][number]) => string;
  groupId?: string;
  onCancelTurn: () => void;
}) {
  const transcript = useTranscriptApprovals();
  const dispatch = useStoreDispatch();
  const locations = new Map(transcript.map((location) => [location.messageId, location]));
  for (const location of transcript) if (location.visible) locations.set(location.messageId, location);
  const fallback = pinned.approvalItems.filter(({ pending }) => !locations.has(pending.message.id));
  const target = pinned.approvalItems.map(({ pending }) => locations.get(pending.message.id))
    .find((location) => location && !location.visible);
  if (!target && !fallback.length) return null;
  return (
    <>
      {target && (
        <button type="button" onClick={() => {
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
            const knownBot = botFor(pending);
            const bot = !botId || knownBot?.id === botId ? knownBot : { id: botId, name: nameFor(item) };
            const askedIn = pending.threadId ?? item.item.threadId;
            const cancel = askedIn === threadId ? onCancelTurn : () => {
              if (groupId) dispatch({ type: "interruptGroup", groupId, threadId: askedIn });
              else if (bot && pending.parallelTitle !== undefined) dispatch({ type: "stopParallelTask", botId: bot.id, threadId: askedIn });
              else if (bot) dispatch({ type: "interrupt", botId: bot.id, threadId: askedIn });
            };
            return (
              <InlineApproval key={item.key} pending={pending} threadId={askedIn} bot={bot} askerName={nameFor(item)}
                fallback={{ cancel, decided: () => pinned.answered(item.key), failed: () => pinned.answerFailed(item.key) }} />
            );
          })}
        </div>
      )}
    </>
  );
}
