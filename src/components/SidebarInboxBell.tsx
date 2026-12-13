// [M-20261210-019] The Inbox behind a bell in the sidebar foot, immediately
// before Connect apps and the same round button (FootRoundButton).
// [D-20261212-052] It opens the Inbox as a tray above it, on Waiting, and
// closes it again (src/lib/inbox-tray.ts; the tray is approvals/InboxTray.tsx).
// A keyboard press moves focus into the tray; a click moves none. Its badge, in the
// iOS manner (a filled pill at the top right, bold digits, "99+" above 99,
// nothing at zero), is the Waiting tab's own number: the requests waiting on
// the person (the server's count) and the notices (inboxWaitingTotal). The
// digits roll to a new count (RollingNumber, #7265).
import { Bell } from "lucide-react";
import { useInboxCount } from "@/lib/approvals-inbox";
import { waitingOnPersonCount } from "@/lib/bot-unread";
import { inboxBadgeText, inboxWaitingTotal, useInboxNotices } from "@/lib/inbox-notices";
import { toggleInboxTray, useInboxTrayCount, useInboxTrayOpen } from "@/lib/inbox-tray";
import { t } from "@/lib/i18n";
import { useStoreSelector } from "@/state/store-selector";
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
  const open = useInboxTrayOpen() !== null;
  const person = useStoreSelector((current) => current.config?.viewer?.principalId);
  const waitingSignal = useStoreSelector((current) => waitingOnPersonCount(current.bots));
  const waiting = useInboxCount(person, waitingSignal);
  const notices = useInboxNotices();
  // while the tray is open its Waiting tab says the number: the bell says the same one
  const shown = useInboxTrayCount();
  const count = shown ?? inboxWaitingTotal(waiting, notices);
  const label = count > 0 ? t("sidebar.inbox.waiting", { count }) : t("sidebar.account.inbox");
  return (
    <FootRoundButton
      bare={bare}
      data-sidebar-inbox-bell=""
      data-inbox-count={count}
      data-open={open ? "" : undefined}
      aria-label={label}
      aria-haspopup="true"
      aria-expanded={open}
      title={label}
      // a click that comes from Enter or Space carries no pointer detail
      onClick={(event) => toggleInboxTray({ focus: event.detail === 0 })}
    >
      <Bell size={18} strokeWidth={2} aria-hidden="true" />
      <InboxBadge count={count} />
    </FootRoundButton>
  );
}
