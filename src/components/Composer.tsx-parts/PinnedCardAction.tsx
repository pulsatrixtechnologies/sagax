import { useState } from "react";
import { markHandled } from "@/lib/approvals-inbox";
import { t } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import { readableError } from "@/lib/plain-error";
import { useStoreDispatch } from "@/state/store-selector";
import { CardCloseButton } from "../AskCard";

export function PinnedCardAction({ item, threadId, onAnswered, onSkip }: {
  item: PinnedItem;
  threadId: string;
  onAnswered: () => void;
  onSkip?: () => void;
}) {
  const dispatch = useStoreDispatch();
  const [settling, setSettling] = useState(false);
  const adminPin = item.kind === "approval" && Boolean(item.pending.message.card?.adminApproval);
  const report = item.kind === "request" && item.message.attention?.routineRunId
    && !item.message.card && !item.message.inputRequest ? item.message : undefined;
  const done = async () => {
    if (!report || settling) return;
    setSettling(true);
    try {
      await markHandled({ botId: item.item.botId, threadId, requestId: `attention:${report.id}` });
      onAnswered();
    } catch (error) {
      dispatch({ type: "error", message: readableError(error) });
    } finally { setSettling(false); }
  };
  if (!report) {
    return onSkip
      ? <CardCloseButton label={t(adminPin ? "common.close" : "waitingCard.skipAria")} onClick={onSkip} className="ms-0" />
      : null;
  }
  return (
    <button type="button" className="ui-button ui-button-sm" data-report-done="" disabled={settling} onClick={() => void done()}>
      {t("approvals.attention.handled")}
    </button>
  );
}
