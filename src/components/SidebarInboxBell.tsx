// [M-20261210-019] The Inbox behind a bell in the sidebar foot, immediately
// before Connect apps and the same round button (FootRoundButton). It opens
// the Inbox on Waiting, as the account menu's Inbox row did. Its badge, in the
// iOS manner (a filled pill at the top right, bold digits, "99+" above 99,
// nothing at zero), is the Waiting tab's own number: the requests waiting on
// the person (the server's count) and the notices (inboxWaitingTotal). The
// digits roll to a new count (RollingNumber, #7265).
import { Bell } from "lucide-react";
import { requestInboxWaiting, useInboxCount } from "@/lib/approvals-inbox";
import { waitingOnPersonCount } from "@/lib/bot-unread";
import { inboxBadgeText, inboxWaitingTotal, useInboxNotices } from "@/lib/inbox-notices";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { RollingNumber } from "./RollingNumber";
import { FootRoundButton } from "./SidebarFootButton";

/** The red count over a round button's top right; the skin's danger fill and its ink. */
export function InboxBadge({ count }: { count: number }) {
  const text = inboxBadgeText(count);
  if (!text) return null;
  return (
    <span
      data-inbox-badge={text}
      aria-hidden="true"
      className="pointer-events-none absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full border-2 border-sidebar bg-danger px-1 text-[11px] font-bold leading-none tabular-nums text-danger-ink"
    >
      <RollingNumber value={text} />
    </span>
  );
}

export function SidebarInboxBell({ bare = false }: { bare?: boolean }) {
  const dispatch = useStoreDispatch();
  const person = useStoreSelector((current) => current.config?.viewer?.principalId);
  const waitingSignal = useStoreSelector((current) => waitingOnPersonCount(current.bots));
  const waiting = useInboxCount(person, waitingSignal);
  const notices = useInboxNotices();
  const count = inboxWaitingTotal(waiting, notices);
  const label = count > 0 ? t("sidebar.inbox.waiting", { count }) : t("sidebar.account.inbox");
  return (
    <FootRoundButton
      bare={bare}
      data-sidebar-inbox-bell=""
      data-inbox-count={count}
      aria-label={label}
      title={label}
      onClick={() => { requestInboxWaiting(); dispatch({ type: "showApprovals" }); }}
    >
      <Bell size={18} strokeWidth={2} aria-hidden="true" />
      <InboxBadge count={count} />
    </FootRoundButton>
  );
}
