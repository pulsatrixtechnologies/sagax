import { createPortal } from "react-dom";
import { activeLocale } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import type { Bot } from "@/state/store";
import type { Pending } from "../PendingApproval";
import { ApprovalReminder } from "./ApprovalReminder";
import { PinnedWaitingCard, type PinnedWaiting } from "./PinnedWaitingCard";

export function ComposerPendingStrip({
  bot,
  groupId,
  pinned,
  overlay,
  threadId,
  storeBots,
  approvalBotFor,
  onCancelTurn,
}: {
  bot?: Bot;
  groupId?: string;
  pinned: PinnedWaiting;
  overlay?: HTMLDivElement | null;
  threadId: string;
  storeBots: readonly Bot[];
  approvalBotFor: (pending: Pending) => Bot | undefined;
  onCancelTurn: () => void;
}) {
  // The server list also feeds Today. Approvals use the transcript; the
  // composer still hosts the other waiting requests.
  // #3438: a question in words names the bot whose work asks it
  const nameFor = (item: PinnedItem) => item.kind === "approval"
    ? item.pending.message.from?.name || item.item.botName || approvalBotFor(item.pending)?.name || bot?.name || ""
    : item.kind === "request"
      ? item.card.botName || bot?.name || item.item.botName
    : item.kind === "other"
      ? item.item.botName || bot?.name || ""
      : storeBots.find((candidate) => candidate.id === item.message.from?.botId)?.name ?? bot?.name ?? item.item.botName;
  const cards = (
    <>
      <ApprovalReminder pinned={pinned} threadId={threadId} storeBots={storeBots} nameFor={nameFor} groupId={groupId} onCancelTurn={onCancelTurn} />
      <PinnedWaitingCard
        pinned={pinned}
        threadId={threadId}
        bot={bot}
        groupId={groupId}
        botFor={approvalBotFor}
        nameFor={nameFor}
        onCancelTurn={onCancelTurn}
        locale={activeLocale()}
      />
    </>
  );
  if (overlay === undefined) return cards;
  return overlay ? createPortal(cards, overlay) : null;
}
