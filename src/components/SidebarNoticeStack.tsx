// D-20261208-034, D-20261208-035, M-20261208-040: actual reminders in the sidebar foot.
// [M-20261210-022] Only these stay here, as they were: the update ready and
// a failed update [D-20261210-037], the release notes, the server restarting
// or upgrading, the server unavailable, and Perspicax unreachable
// [D-20261210-038]. Every other notice is an Inbox item behind the foot's
// bell [M-20261210-019]. The shell's one source computes them all
// (approvals/InboxNotices.tsx); this stack draws the sidebar's few.
import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { useSidebarNotices, type InboxNotice } from "@/lib/inbox-notices";
import { t } from "@/lib/i18n";
import { closeNotices, toggleNotices, useNoticesOpen } from "@/lib/notices-focus";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { NOTICE_ICON, NOTICE_LABEL } from "./approvals/InboxNotices";
import "./sidebar-notice-stack.css";

export function NoticeCards({ notices, afterAction }: { notices: readonly InboxNotice[]; afterAction?: () => void }) {
  const [top, ...rest] = notices;
  if (!top) return null;
  const Icon = NOTICE_ICON[top.family];
  return (
    <div className="sb-notice-stack" data-sidebar-notice-stack="" data-behind={Math.min(rest.length, 2)}>
      <div className="sb-notice-ghost sb-notice-ghost-2" aria-hidden="true" />
      <div className="sb-notice-ghost sb-notice-ghost-1" aria-hidden="true" />
      <section className="sb-notice-card" key={top.id} aria-label={t(NOTICE_LABEL[top.family])}>
        <header className="sb-notice-head">
          <span className="sb-notice-tile" data-family={top.family} aria-hidden="true"><Icon size={13} strokeWidth={2} /></span>
          <span className="sb-notice-tag">{t(NOTICE_LABEL[top.family])}</span>
          <button type="button" className="sb-notice-close focus-visible:ring-2 focus-visible:ring-focus" aria-label={t("connectionNotice.dismiss")} onClick={top.dismiss}><X size={13} aria-hidden="true" /></button>
        </header>
        <h3 className="sb-notice-title" role="status">{top.title}</h3>
        {top.body && <p className="sb-notice-body">{top.body}</p>}
        {top.thumb && <div className="sb-notice-thumb"><img src={top.thumb} alt="" /></div>}
        {(top.action || rest.length > 0) && (
          <footer className="sb-notice-foot mt-2">
            {top.action && <button type="button" className="sb-notice-action focus-visible:ring-2 focus-visible:ring-focus" onClick={() => { top.action?.run(); afterAction?.(); }}>{top.action.label}</button>}
            {rest.length > 0 && <span className="sb-notice-meta">{t("sidebar.notices.remaining", { count: rest.length })}</span>}
          </footer>
        )}
      </section>
    </div>
  );
}

/** The collapsed rail keeps them behind one button. Its glyph is the top
 * notice's own (the bell is the Inbox's, M-20261210-019). */
function RailNotices({ notices }: { notices: readonly InboxNotice[] }) {
  const open = useNoticesOpen();
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const label = t("settings.section.notifications");
  const Icon = NOTICE_ICON[notices[0]?.family ?? "new"];
  usePopoverDismiss(open, root, () => closeNotices());
  return (
    <div ref={root} className="relative flex justify-center">
      <button type="button" aria-label={label} title={label} aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => toggleNotices()} data-sidebar-rail-notices=""
        className="grid size-9 place-items-center rounded-lg text-sidebar-ink hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus">
        <Icon size={17} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} role="region" aria-label={label} className="absolute bottom-0 left-full z-40 ml-2 w-64">
          <NoticeCards notices={notices} afterAction={() => closeNotices()} />
        </div>
      )}
    </div>
  );
}

export function SidebarNoticeStack({ rail }: { rail: boolean }) {
  const notices = useSidebarNotices();
  useEffect(() => {
    if (!notices.length) closeNotices();
  }, [notices.length]);
  if (!notices.length) return null;
  return rail ? <RailNotices notices={notices} /> : <NoticeCards notices={notices} />;
}
