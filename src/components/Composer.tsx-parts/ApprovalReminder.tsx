import { CornerLeftUp } from "lucide-react";
import { useVisibleApprovals } from "@/lib/approval-visibility";
import { t } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import { useShowThreads } from "@/lib/thread-preferences";
import { openThread } from "@/state/store";
import { useStoreDispatch, useStoreGetter } from "@/state/store-selector";

export function ApprovalReminder({ items, threadId }: { items: readonly PinnedItem[]; threadId: string }) {
  const visible = useVisibleApprovals();
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const showThreads = useShowThreads();
  const displayThread = (item: PinnedItem) => item.threadId ?? (item.kind === "approval" && item.pending.message.card?.approvalOrigin ? threadId : item.item.threadId);
  const next = items.find((item) => item.kind === "approval" &&
    !visible.has(`${displayThread(item)}:${item.pending.message.id}`));
  if (!next || next.kind !== "approval") return null;
  // For a relay, the message lives here while its decision routes elsewhere.
  const where = displayThread(next);
  const jump = () => {
    if (where !== threadId && !openThread(dispatch, { botId: next.item.botId, threadId: where }, getState(), showThreads)) return;
    dispatch({ type: "focusMessage", threadId: where, messageId: next.pending.message.id });
  };
  return (
    <button type="button" onClick={jump} data-approval-reminder=""
      className="mb-2 inline-flex min-h-8 items-center gap-1.5 rounded-full bg-composer px-3 text-[12px] text-ink-secondary ring-1 ring-composer-ring hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
      <CornerLeftUp size={13} aria-hidden="true" />
      {t("approval.card.reviewPending")}
    </button>
  );
}
