// The folded lines of the Inbox tray [D-20261212-052]: a waiting request as
// one row (who, where, what it asks, how long it has waited), one of the
// app's notices as a row marked with its family (To fix, To answer, New,
// Tip) that opens to its words, its action and its close, and the ignored
// requests with Restore. Never an id on screen.
import { KeyRound, Lock, X } from "lucide-react";
import type { ReactNode } from "react";

import type { InboxApproval } from "../../../shared/approvals-inbox";
import { inboxTitle, inboxWhere, withoutIds } from "@/lib/approvals-inbox";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import type { InboxNotice } from "@/lib/inbox-notices";
import type { Bot, Message } from "@/state/store";
import { DeliveryRow } from "./InboxDelivery";
import { AgePill, InboxAvatar, ageLabel } from "./ApprovalRow";
import { NOTICE_ICON, NOTICE_LABEL } from "./InboxNotices";
import { TRAY_CARD, TRAY_ICON_BUTTON, TRAY_OPEN_FOCUS, TRAY_PILL, TrayTick } from "./InboxTrayCard";
import { bulkable, type InboxTrayList } from "./useInboxTrayList";

/** A folded line: the card's fill, one click opens it. */
const TRAY_ROW = cn(TRAY_CARD, "flex min-h-[52px] w-full items-center gap-2.5 px-3 py-[9px] text-start transition-colors hover:bg-ink/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus");

/** The family's tile and chip, from the skin's own tones. */
const NOTICE_TILE = {
  wait: "bg-warning/20 text-warning", fix: "bg-danger/15 text-danger", new: "bg-ink/[0.07] text-ink-secondary", tip: "bg-ink/[0.07] text-ink-secondary",
} as const;
const NOTICE_CHIP = {
  wait: "bg-warning/14 text-warning", fix: "bg-danger/12 text-danger", new: "bg-ink/[0.07] text-ink-secondary", tip: "bg-ink/[0.07] text-ink-secondary",
} as const;

function RowWords({ name, where, marks, line }: { name: string; where?: string; marks?: ReactNode; line: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] leading-[17px] text-ink">
        <span className="min-w-0 truncate"><span className="font-semibold">{name}</span>{where && <span className="text-ink-secondary"> · {where}</span>}</span>
        {marks}
      </span>
      <span className="block truncate text-[13px] leading-[18px] text-ink-secondary">{line}</span>
    </span>
  );
}

export function InboxRequestRow({ entry, list }: { entry: InboxApproval; list: InboxTrayList }) {
  const site = entry.kind === "handoff" ? (entry.message as Message | undefined)?.signIn?.site : undefined;
  const title = site ? t("signIn.rowLabel", { site }) : inboxTitle(entry);
  if (entry.kind === "handoff") {
    return (
      <div data-key={entry.key} data-approval-row={entry.kind}>
        <DeliveryRow kind="handoff" heading={`${entry.botName} · ${t("inbox.tray.work")}`} age={ageLabel(entry.at, list.now)} onClick={() => list.openChat(entry)}>
          {title}
        </DeliveryRow>
      </div>
    );
  }
  const waits = !entry.decidable
    ? entry.waitingOn === "admin" ? t("approvals.waitingAdmin") : t("approvals.waitingOn", { name: entry.waitingOnName ?? entry.ownerName ?? t("approval.someone") })
    : "";
  const tick = list.bulk.selecting && bulkable(entry);
  return (
    <div className="flex items-center gap-2" data-key={entry.key}>
      {tick && <TrayTick checked={list.bulk.checked.has(entry.key)} label={t("approvals.select", { title })} onToggle={() => list.bulk.toggle(entry.key)} />}
      <button type="button" data-approval-row={entry.kind} className={cn(TRAY_ROW, list.arrived.has(entry.key) && "approval-row-enter")} onClick={() => list.setSelected(entry.key)}>
        <InboxAvatar bot={list.bots.get(entry.botId)} name={entry.botName} size={28} />
        <RowWords
          name={entry.botName}
          where={withoutIds(inboxWhere(entry))}
          line={waits ? `${title} · ${waits}` : title}
          marks={<>
            {entry.confidential && <Lock size={11} aria-label={t("approvals.confidential")} className="shrink-0 text-ink-secondary" />}
            {entry.needsKey && <KeyRound size={11} aria-label={t("approvals.needsKey")} className="shrink-0 text-warning" />}
          </>}
        />
        <AgePill at={entry.at} now={list.now} />
      </button>
    </div>
  );
}

function NoticeTile({ notice, size }: { notice: InboxNotice; size: number }) {
  const Icon = NOTICE_ICON[notice.family];
  return (
    <span aria-hidden="true" style={{ width: size, height: size }} className={cn("flex shrink-0 items-center justify-center rounded-full", NOTICE_TILE[notice.family])}>
      <Icon size={size > 28 ? 17 : 15} strokeWidth={2} />
    </span>
  );
}

/** One of the app's notices: folded, a row with its family as a chip; open,
 * its words, its action and its close (the same "closed" memory as always). */
export function InboxNoticeItem({ notice, open, onOpen, bot }: {
  notice: InboxNotice;
  open: boolean;
  onOpen: () => void;
  /** the bot the notice is about, when the tray knows it: the folded row wears its mascot */
  bot?: Bot;
}) {
  const family = t(NOTICE_LABEL[notice.family]);
  if (!open) {
    return (
      <button type="button" data-inbox-notice={notice.family} data-inbox-notice-row="" className={TRAY_ROW} onClick={onOpen}>
        {bot ? <InboxAvatar bot={bot} name={bot.name} size={28} /> : <NoticeTile notice={notice} size={28} />}
        <span className="min-w-0 flex-1">
          <span data-inbox-notice-title="" className="block truncate text-[13px] font-semibold leading-[17px] text-ink">{notice.title}</span>
          {notice.body && <span className="block truncate text-[13px] leading-[18px] text-ink-secondary">{notice.body}</span>}
        </span>
        <span className={cn("shrink-0 rounded-full px-1.5 py-px text-[11px] font-medium", NOTICE_CHIP[notice.family])}>{family}</span>
      </button>
    );
  }
  const closeLabel = t("connectionNotice.dismiss");
  return (
    <section data-inbox-notice={notice.family} data-inbox-open="notice" aria-label={notice.title} className={cn(TRAY_CARD, TRAY_OPEN_FOCUS, "flex flex-wrap items-start gap-x-3 gap-y-2.5 p-3")}>
      <NoticeTile notice={notice} size={32} />
      <div className="min-w-0 flex-1">
        <div className="text-[12px] leading-4 text-ink-secondary">{family}</div>
        <div data-inbox-notice-title="" className="text-[14px] font-medium leading-5 text-ink">{notice.title}</div>
        {notice.body && <div className="text-[12.5px] leading-[18px] text-ink-secondary">{notice.body}</div>}
      </div>
      <button type="button" data-inbox-notice-close="" className={TRAY_ICON_BUTTON} aria-label={closeLabel} title={closeLabel} onClick={notice.dismiss}>
        <X size={15} aria-hidden="true" />
      </button>
      {notice.action && (
        <div className="basis-full ps-11">
          <button type="button" data-inbox-notice-action="" className={TRAY_PILL} onClick={notice.action.run}>{notice.action.label}</button>
        </div>
      )}
    </section>
  );
}

/** A quiet label over a group of rows. */
export function TrayLabel({ children, after }: { children: ReactNode; after?: ReactNode }) {
  return (
    <div className="flex min-h-[18px] items-center gap-2 px-0.5 text-[13px] leading-[18px] text-ink-tertiary">
      <span className="min-w-0 truncate">{children}</span>
      {after}
    </div>
  );
}

/** A group of rows on one card. */
export const TRAY_GROUP = "flex flex-col overflow-hidden rounded-xl bg-inset py-1";
export const TRAY_GROUP_ROW = "flex min-h-[46px] w-full items-center gap-2.5 px-3 py-[7px] text-start";

/** The Ignored view: what the person set aside, each with Restore. Nothing is answered here. */
export function InboxIgnoredList({ list }: { list: InboxTrayList }) {
  if (list.shown.length === 0) return null;
  return (
    <>
      <TrayLabel>{t("approvals.filter.ignored")}</TrayLabel>
      <div className={TRAY_GROUP} data-inbox-ignored="">
        {list.shown.map((entry) => (
          <div key={entry.key} data-key={entry.key} data-approval-row={entry.kind} className={TRAY_GROUP_ROW}>
            <InboxAvatar bot={list.bots.get(entry.botId)} name={entry.botName} size={24} />
            <RowWords name={entry.botName} where={withoutIds(inboxWhere(entry))} line={inboxTitle(entry)} />
            <button type="button" data-inbox-ignore="" className={TRAY_PILL} disabled={list.changingIgnore !== null} onClick={() => { void list.changeIgnored(entry, false); }}>
              {t("approvals.restore")}
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
