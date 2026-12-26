import { Check } from "lucide-react";
import { useState } from "react";
import { markHandled } from "@/lib/approvals-inbox";
import { t } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import { servedItemPlace } from "@/lib/pinned-waiting";
import { readableError } from "@/lib/plain-error";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useStoreDispatch } from "@/state/store-selector";
import { CardCloseButton } from "../AskCard";
import { UiMovable, useUiCustomize, useUiZoneProps } from "../ui-customize";

export function PinnedCardAction({ item, threadId, sole = false, onAnswered, onSkip }: {
  item: PinnedItem;
  threadId: string;
  /** #9817: nothing else waits in this conversation */
  sole?: boolean;
  onAnswered: () => void;
  onSkip?: () => void;
}) {
  const dispatch = useStoreDispatch();
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const zone = useUiZoneProps("waitingActions");
  const [settling, setSettling] = useState(false);
  const adminPin = item.kind === "approval" && Boolean(item.pending.message.card?.adminApproval);
  const report = item.kind === "request" && item.message.attention?.routineRunId
    && !item.message.card && !item.message.inputRequest;
  // #9817: the only open request is marked done from its card. A question or
  // an approval needs its answer, and a form its fields.
  const place = sole && item.item.kind === "request" ? servedItemPlace(item.item) : undefined;
  const direct = place && (customize.active ? customize.draft : layout).zones.waitingActions.order.includes("done");
  const done = async () => {
    if (!place || settling) return;
    setSettling(true);
    try {
      await markHandled({ botId: place.botId, threadId, requestId: `attention:${place.messageId}` });
      onAnswered();
    } catch (error) {
      dispatch({ type: "error", message: readableError(error) });
    } finally { setSettling(false); }
  };
  return (
    <>
      {direct && (
        <span {...zone} className="contents">
          <UiMovable zoneId="waitingActions" id="done" label={t("approvals.attention.handled")} inertContent>
            <button type="button" className="ui-button ui-button-sm shrink-0 whitespace-nowrap" data-report-done="" disabled={settling} onClick={() => void done()}
              aria-label={t("approvals.attention.handled")} title={t("approvals.attention.handled")}>
              {/* a narrow card (not window): the check alone */}
              <Check className="size-4 @[34rem]/pinrow:hidden" aria-hidden="true" />
              <span className="hidden @[34rem]/pinrow:inline">{t("approvals.attention.handled")}</span>
            </button>
          </UiMovable>
        </span>
      )}
      {/* a report's direct action stands in for the skip; hidden or not
          offered, the skip is how its card closes */}
      {onSkip && !(direct && report) && <CardCloseButton label={t(adminPin ? "common.close" : "waitingCard.skipAria")} onClick={onSkip} className="ms-0" />}
    </>
  );
}
