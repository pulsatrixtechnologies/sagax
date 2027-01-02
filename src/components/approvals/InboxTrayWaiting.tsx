// The Inbox tray's Waiting tab [D-20261212-052]: the requests stacked, the
// one that is open drawn as its card and the others as rows; an answered one
// folded in its place; the app's notices as rows of the same stack; what
// waited while the person was quiet; the Ignored view; and the answer to
// several at once (ticks, one floating bar, one confirmation).
import { X } from "lucide-react";
import { useState } from "react";

import { bulkPlan, type InboxApproval, type InboxBulkRefusal } from "../../../shared/approvals-inbox";
import { ConfirmDialog } from "../ConfirmDialog";
import { WaitingCardFold } from "../WaitingCardFold";
import { UiMovable, useUiCustomize, useUiZoneProps } from "../ui-customize";
import { defaultZoneOrder, zoneComponent } from "@/lib/ui-layout/registry";
import { UiAllHidden } from "../ui-customize/UiAllHidden";
import { DeliveryRow, isFileDelivery, RoomDelivery } from "./InboxDelivery";
import { SkeletonInbox } from "../Skeleton";
import { inboxTitle } from "@/lib/approvals-inbox";
import { t } from "@/lib/i18n";
import type { Bot } from "@/state/store";
import { InboxAvatar } from "./ApprovalRow";
import { HeldSignalsGroup } from "./HeldSignalsGroup";
import { InboxOpenCard, InboxOutcomeCard, TRAY_ICON_BUTTON, TRAY_PILL, TRAY_PILL_PRIMARY } from "./InboxTrayCard";
import { InboxIgnoredList, InboxNoticeItem, InboxPageRequestRow, InboxRequestRow, TrayLabel, type InboxPageRows } from "./InboxTrayRows";
import type { InboxBulk, InboxStackItem, InboxTrayList } from "./useInboxTrayList";

/** The line that opens a group, in the tray's own quiet words. */
const TRAY_FOLD_LINE = "flex min-h-[26px] items-center gap-1.5 self-start rounded-full px-2.5 text-[12.5px] leading-[18px] text-ink-secondary transition-colors hover:bg-ink/[0.05] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

const REFUSAL_KEY: Record<InboxBulkRefusal | "gone", Parameters<typeof t>[0]> = {
  question: "approvals.bulk.skip.question",
  proposal: "approvals.bulk.skip.proposal",
  "needs-key": "approvals.bulk.skip.needsKey",
  confidential: "approvals.bulk.skip.confidential",
  "not-yours": "approvals.bulk.skip.notYours",
  special: "approvals.bulk.skip.special",
  gone: "approvals.bulk.skip.gone",
};

export function InboxBulkConfirm({ decision, selected, bots, busy, onCancel, onConfirm }: {
  decision: "allow" | "deny";
  selected: readonly InboxApproval[];
  bots: ReadonlyMap<string, Bot>;
  busy: boolean;
  onCancel: () => void;
  /** `always`: keep each card's own Always allow too (2026-10-19) */
  onConfirm: (always: boolean) => void;
}) {
  const plan = bulkPlan(selected, decision);
  const [always, setAlways] = useState(false);
  // every card a bulk Always allow covers must have its own rule to keep
  const alwaysOffered = decision === "allow" && plan.answered.length > 0 && plan.answered.every((entry) => Boolean(entry.alwaysRule) && entry.alwaysKind === plan.answered[0]?.alwaysKind);
  const allow = decision === "allow";
  return (
    <ConfirmDialog
      open
      tone={allow ? "neutral" : "danger"}
      title={t(allow ? "approvals.bulk.confirmAllowTitle" : "approvals.bulk.confirmDenyTitle", { count: plan.answered.length })}
      body={t(allow ? (always ? "approvals.bulk.alwaysNote" : "approvals.bulk.onceOnly") : "approvals.bulk.denyNote")}
      confirmLabel={t(allow ? "approvals.bulk.allowN" : "approvals.bulk.denyN", { count: plan.answered.length })}
      pending={busy}
      confirmDisabled={plan.answered.length === 0}
      onCancel={onCancel}
      onConfirm={() => onConfirm(always && alwaysOffered)}
      extra={
        <div data-bulk-confirm={decision}>
          {alwaysOffered && (
            <label className="mb-2 flex items-center gap-2 text-[13px] text-ink" data-bulk-always="">
              <input type="checkbox" checked={always} onChange={(event) => setAlways(event.target.checked)} />
              {t("approvals.bulk.always")}
            </label>
          )}
          <ul className="max-h-48 divide-y divide-hairline/30 overflow-y-auto rounded-xl border border-hairline/40" data-bulk-list="answered">
            {plan.answered.map((entry) => (
              <li key={entry.key} className="flex items-center gap-2.5 px-3 py-2">
                <InboxAvatar bot={bots.get(entry.botId)} name={entry.botName} size={22} />
                <span className="shrink-0 text-[12.5px] font-medium text-ink">{entry.botName}</span>
                <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{always && entry.alwaysRule ? entry.alwaysRule : inboxTitle(entry)}</span>
                {entry.destination && <span className="shrink-0 text-[11.5px] text-ink-tertiary">{t(`approvals.destination.${entry.destination}`)}</span>}
              </li>
            ))}
          </ul>
          {plan.skipped.length > 0 && (
            <div className="mt-2 text-[12px] text-ink-secondary" data-bulk-list="skipped">
              <div className="font-medium text-ink-secondary">{t("approvals.bulk.skippedTitle", { count: plan.skipped.length })}</div>
              <ul className="mt-1 flex flex-col gap-0.5">
                {plan.skipped.map(({ entry, reason }) => (
                  <li key={entry.key} className="truncate">{entry.botName} · {inboxTitle(entry)} · {t(REFUSAL_KEY[reason])}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      }
    />
  );
}

/** The answer to several at once: a pill floating over the tray's foot
 * while the person ticks requests (More options > Select several, or X). */
export function InboxBulkBar({ bulk }: { bulk: InboxBulk }) {
  if (!bulk.selecting) return null;
  const count = bulk.checked.size;
  const stopLabel = t("inbox.tray.selectStop");
  return (
    <div data-bulk-bar="" className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
      <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-full bg-raised py-1.5 pe-1.5 ps-3.5 text-[13px] leading-5 text-ink menu-edge">
        {count > 0 ? (
          <>
            <span className="shrink-0 font-medium">{t("approvals.bulk.selected", { count })}</span>
            <button type="button" data-bulk="deny" onClick={() => bulk.setConfirm("deny")} className={TRAY_PILL}>{t("approvals.bulk.deny")}</button>
            <button type="button" data-bulk="allow" onClick={() => bulk.setConfirm("allow")} className={TRAY_PILL_PRIMARY}>{t("approvals.bulk.allow")}</button>
          </>
        ) : (
          <button type="button" data-bulk="all" disabled={bulk.decidable.length === 0} onClick={bulk.checkAll} className={TRAY_PILL}>
            {t("approvals.bulk.selectAll", { count: bulk.decidable.length })}
          </button>
        )}
        <button type="button" data-bulk="stop" onClick={bulk.stop} aria-label={stopLabel} title={stopLabel} className={TRAY_ICON_BUTTON}><X size={15} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

function EmptyCalm({ filtered, onClear, onHistory }: { filtered: boolean; onClear: () => void; onHistory: () => void }) {
  if (filtered) {
    return (
      <div data-approvals-empty="filtered" className="flex flex-col items-center gap-2 px-6 py-10 text-center">
        <div className="text-[15px] font-medium leading-[22px] text-ink">{t("approvals.empty.filtered")}</div>
        <button type="button" onClick={onClear} className={TRAY_PILL}>{t("approvals.filter.clear")}</button>
      </div>
    );
  }
  return (
    <DeliveryRow kind="empty" heading={t("inbox.tray.current")} onClick={onHistory}>
      {t("inbox.tray.empty")}
    </DeliveryRow>
  );
}

/** One waiting request: its card when it is open, its row otherwise. A request that heads a
 * group is followed by the line that opens it; an older request of that group sits under it,
 * set in, with its own row, its own card and its own answer [D-20261212-104]. */
function InboxRequest({ item, list, page }: { item: Extract<InboxStackItem, { kind: "request" }>; list: InboxTrayList; page?: InboxPageRows }) {
  const card = page
    ? <InboxPageRequestRow entry={item.entry} list={list} page={page} />
    : list.selected === item.key
    ? <InboxOpenCard entry={item.entry} list={list} />
    : <InboxRequestRow entry={item.entry} list={list} />;
  if (item.under) return <div data-waiting-folded="" className="ps-5">{card}</div>;
  if (!item.fold) return card;
  const { head, count, open } = item.fold;
  return (
    <div data-waiting-group={head} className="flex flex-col gap-1">
      {card}
      <WaitingCardFold count={count} open={open} onToggle={() => list.toggleGroup(head)} className={TRAY_FOLD_LINE} />
    </div>
  );
}

const INBOX_IDS = defaultZoneOrder("inbox");

/** `page`: the list of the full page (#11389). The open request stands beside
 * it, so every request here is a row. */
export function InboxTrayWaiting({ list, page }: { list: InboxTrayList; page?: InboxPageRows }) {
  const zone = useUiZoneProps("inbox");
  const customize = useUiCustomize();
  const clear = () => list.patch({ scope: "all", bot: "", kind: "", risky: false });
  const history = () => list.patch({ tab: "history" });
  if (list.loading) return <SkeletonInbox label={t("approvals.loading")} />;
  const held = (
    <HeldSignalsGroup items={list.held.shown} bots={list.bots} now={list.now} onOpen={list.openHeld} onDismiss={list.held.dismiss} />
  );
  if (list.viewingIgnored) {
    return list.shown.length === 0
      ? <EmptyCalm filtered onClear={clear} onHistory={history} />
      : <InboxIgnoredList list={list} />;
  }
  const requests = list.stack.filter(item => item.kind === "outcome" || (item.kind === "request" && item.entry.kind !== "handoff"));
  const work = list.stack.filter(item => item.kind === "request" && item.entry.kind === "handoff");
  const messages = list.messages.filter(row => !isFileDelivery(row));
  const files = list.messages.filter(isFileDelivery);
  const hasWork = work.length + files.length > 0;
  const combined = requests.length > 0 && hasWork && messages.length > 0 &&
    list.sections.includes("messages") && list.sections.indexOf("work") === list.sections.indexOf("messages") + 1;
  const empty = !list.error && !list.stack.length && list.pendingCount === 0 && !list.messages.length && !list.held.shown.length && !list.filtered;
  const roomRow = (row: InboxTrayList["messages"][number]) => (
    <RoomDelivery key={`${row.threadId}:${row.messageId}`} row={row} now={list.now} onOpen={() => list.openMessage(row)} />
  );
  const content: Record<string, React.ReactNode> = {
    requests: requests.length > 0 && <>
      {(!page || messages.length > 0 || hasWork) && <TrayLabel>{t("inbox.tray.agreement")}</TrayLabel>}
      {requests.map(item => item.kind === "outcome"
        ? <InboxOutcomeCard key={item.key} outcome={item.outcome} list={list} />
        : item.kind === "request" && <InboxRequest key={item.key} item={item} list={list} page={page} />)}
    </>,
    messages: messages.length > 0 && <>
      <TrayLabel>{t(combined ? "inbox.tray.combined" : "inbox.tray.read")}</TrayLabel>
      {messages.map(roomRow)}
    </>,
    work: hasWork && <>
      {!combined && <TrayLabel>{t("inbox.tray.work")}</TrayLabel>}
      {files.map(roomRow)}
      {work.map(item => item.kind === "request" && <InboxRequest key={item.key} item={item} list={list} />)}
    </>,
    empty: empty && <EmptyCalm filtered={false} onClear={clear} onHistory={history} />,
  };
  // Nothing at all in the tray: what is left to show has nothing in it (#11438).
  const blank = !list.sections.some(id => content[id]) && !list.stack.some(item => item.kind === "notice")
    && !list.held.shown.length && !list.error && !(list.filtered && list.shown.length === 0);
  return (
    <>
      <div {...zone} className="contents">
        {list.sections.map(id => {
          const spec = zoneComponent("inbox", id);
          if (!spec || (!content[id] && !customize.active)) return null;
          return <UiMovable key={id} zoneId="inbox" id={id} list={list.sections} label={t(spec.labelKey as Parameters<typeof t>[0])}>{content[id]}</UiMovable>;
        })}
        {blank && <UiAllHidden zoneId="inbox" ids={INBOX_IDS} empty />}
      </div>
      {list.stack.map(item => item.kind === "notice" &&
        <InboxNoticeItem key={item.key} notice={item.notice} bot={item.notice.botId ? list.bots.get(item.notice.botId) : undefined} open={!page && list.selected === item.key} current={(page?.current ?? page?.cursor) === item.key} onOpen={() => (page ? page.open(item.key) : list.setSelected(item.key))} />)}
      {list.filtered && list.shown.length === 0 && <EmptyCalm filtered onClear={clear} onHistory={history} />}
      {held}
    </>
  );
}
