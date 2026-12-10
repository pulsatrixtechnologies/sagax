// D-20261208-034, D-20261208-035, M-20261208-040: actual reminders in the sidebar foot.
import { useContext, useEffect, useId, useRef, useState } from "react";
import { Bell, CircleAlert, KeyRound, Lightbulb, Sparkles, X } from "lucide-react";
import { useConnectionNotice } from "@/lib/connection-notice";
import { limitLine, useEngineLimits } from "@/lib/limit-resets";
import { dismissLimitNotice, dismissNotice, forgetNotice, limitNoticeDismissed, noticeDismissed } from "@/lib/limit-notice-dismissals";
import { useMyEngines } from "@/lib/perspicax-org";
import { useUpdaterState } from "@/lib/updater";
import { openUpdatePrompt, requestUpdateCheck } from "@/lib/update-prompt";
import { retryLiveEventsNow } from "@/lib/live-events";
import { hostedMember } from "@/lib/onboarding";
import { isRoutineProblemRun } from "@/lib/routines";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { currentProfileView } from "@/state/store/reduce-profile";
import { canOpenPersonalHere, connectionNoticeText, openPersonal } from "./ConnectionNotice";
import { useWhatsNewNotice } from "./ReleaseNotesPrompt";
import { usePopoverDismiss } from "@/hooks/use-popover-dismiss";
import { rememberSharedHintDismissed, sharedHintDismissed } from "./onboarding/SharedWorkspaceHint";
import { WelcomeViewerContext } from "./onboarding/welcome-viewer";
import "./sidebar-notice-stack.css";

const ICON = { wait: KeyRound, fix: CircleAlert, new: Sparkles, tip: Lightbulb } as const;

type Notice = {
  id: string;
  family: keyof typeof ICON;
  title: string;
  body?: string;
  suspended?: boolean;
  action?: { label: string; run: () => void };
  dismiss: () => void;
};

function useSidebarNotices(): Notice[] {
  const dispatch = useStoreDispatch();
  const viewer = useContext(WelcomeViewerContext);
  const view = useStoreSelector((state) => state.activeView);
  const replay = useStoreSelector((state) => state.welcomeOpen);
  const settings = useStoreSelector((state) => state.appSettingsOpen);
  const profileRoutines = useStoreSelector((state) => currentProfileView(state)?.startsWith("routine") ?? false);
  const waiting = useStoreSelector((state) => state.bots.filter((bot) => !bot.hidden).flatMap((bot) =>
    (bot.tasks ?? []).filter((task) => task.activity === "waiting-on-you").map((task) => task.threadId)).sort().join(","));
  const waitingCount = waiting ? waiting.split(",").length : 0;
  const limits = useEngineLimits();
  const engines = useMyEngines();
  const update = useUpdaterState();
  const failures = useStoreSelector((state) => state.routineRuns
    .filter((run) => isRoutineProblemRun(run) && !run.seenAt).map((run) => run.id).sort(), (a, b) => a.length === b.length && a.every((id, index) => id === b[index]));
  const connection = useConnectionNotice();
  const release = useWhatsNewNotice();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [tipSeen, setTipSeen] = useState(sharedHintDismissed);
  const hide = (id: string) => setHidden((before) => new Set([...before, id]));
  const notices: Notice[] = [];
  if (connection) {
    const personal = connection.kind === "server_unreachable" && canOpenPersonalHere();
    const retry = connection.kind === "server_unreachable" || connection.kind === "perspicax_unreachable";
    notices.push({ id: connection.kind, family: retry ? "fix" : "new",
      title: connectionNoticeText(connection.kind), dismiss: connection.dismiss,
      action: personal ? { label: t("connectionNotice.openPersonal"), run: openPersonal }
        : retry ? { label: t("chat.retry"), run: retryLiveEventsNow } : undefined });
  }
  if (waitingCount > 0) {
    const id = `approvals:${waiting}`;
    notices.push({ id, family: "wait", title: t("sidebar.profile.openApprovals", { count: waitingCount }),
      suspended: view === "approvals",
      action: { label: t("sidebar.notices.review"), run: () => dispatch({ type: "showApprovals" }) },
      dismiss: () => hide(id) });
  }
  const persist = (id: string) => () => { dismissNotice(id); hide(id); };
  const failuresId = `routines:${failures.join(",")}`;
  if (failures.length && !noticeDismissed(failuresId)) {
    const id = failuresId;
    notices.push({ id, family: "fix", title: t(failures.length === 1 ? "myProfile.routines.failedOne" : "myProfile.routines.failed", { count: failures.length }),
      suspended: view === "routines" || profileRoutines,
      action: { label: t("routines.logs"), run: () => dispatch({ type: "showRoutines", section: "logs", runStatus: "problems" }) },
      dismiss: persist(id) });
  }
  for (const engine of engines ?? []) {
    if (engine.sharesSignInWith || (engine.myTurns !== "expired" && !engine.subscription?.expired
      && !engine.accounts?.some((account) => account.signedIn && account.expired))) continue;
    const id = `account:${engine.instanceId}`;
    if (noticeDismissed(id)) continue;
    notices.push({ id, family: "wait", title: engine.displayName, body: t("providers.summary.reconnect"), suspended: settings,
      action: { label: t("providers.do.signInAgain"), run: () => dispatch({ type: "toggleAppSettings", open: true, section: "providers" }) },
      dismiss: persist(id) });
  }
  for (const limit of limits) {
    // Closed per account and window, kept across refreshes and restarts (M-20261209-042); the id is the account.
    if (!limit.blocked || limitNoticeDismissed(limit)) continue;
    const id = `limit:${limit.engine}`;
    notices.push({ id, family: "fix", title: limitLine(limit), suspended: settings,
      action: { label: t("settings.section.usage"), run: () => dispatch({ type: "toggleAppSettings", open: true, section: "usage" }) },
      dismiss: () => { dismissLimitNotice(limit); hide(id); } });
  }
  const updateId = update ? `update:${update.status}:${update.version ?? ""}` : "";
  if ((update?.status === "downloaded" || update?.status === "error") && !(update.status === "error" && noticeDismissed(updateId))) {
    const ready = update.status === "downloaded";
    const id = updateId;
    notices.push({ id, family: ready ? "new" : "fix",
      title: ready ? t("releaseNotes.readyTitle") : t("updates.problem.failedTitle"),
      body: ready ? t("releaseNotes.updateReady", { version: update.version ?? "" }) : undefined,
      action: { label: t(ready ? "releaseNotes.update" : "updates.problem.retry"),
        run: () => { hide(id); if (ready) openUpdatePrompt(); else requestUpdateCheck(); } },
      dismiss: ready ? () => hide(id) : persist(id) });
  }
  if (release) {
    notices.push({ id: `release:${release.version}`, family: "new", title: t("releaseNotes.whatsNew", { version: release.version }),
      action: { label: t("releaseNotes.browseTitle"), run: release.open }, dismiss: release.dismiss });
  }
  if (viewer && hostedMember(viewer) && !window.ogb?.remoteClient?.active && !tipSeen && !replay && !sharedHintDismissed()) {
    const dismiss = () => { rememberSharedHintDismissed(); setTipSeen(true); };
    notices.push({ id: "shared-workspace", family: "tip", title: t("onboarding.shared.title"),
      body: t("onboarding.shared.body"), action: { label: t("onboarding.spot.gotIt"), run: dismiss }, dismiss });
  }
  // An account connected again ends its reconnect dismissal; only a loaded list counts, never a reload gap.
  const connectedIds = JSON.stringify((engines ?? []).filter((engine) => !(engine.sharesSignInWith || engine.myTurns === "expired"
    || engine.subscription?.expired || engine.accounts?.some((account) => account.signedIn && account.expired))).map((engine) => engine.instanceId));
  useEffect(() => { for (const id of JSON.parse(connectedIds) as string[]) forgetNotice(`account:${id}`); }, [connectedIds]);
  // Remember dismissal only while the matching occurrence is present.
  const currentIds = JSON.stringify(notices.map((notice) => notice.id));
  useEffect(() => {
    const active = new Set<string>(JSON.parse(currentIds));
    setHidden((before) => {
      const remaining = new Set([...before].filter((id) => active.has(id)));
      return remaining.size === before.size ? before : remaining;
    });
  }, [currentIds]);
  return notices.filter((notice) => !notice.suspended && !hidden.has(notice.id));
}

const LABEL = {
  wait: "sidebar.notices.wait", fix: "sidebar.notices.fix",
  new: "sidebar.notices.new", tip: "sidebar.notices.tip",
} as const;

export function NoticeCards({ notices, afterAction }: { notices: Notice[]; afterAction?: () => void }) {
  const [top, ...rest] = notices;
  if (!top) return null;
  const Icon = ICON[top.family];
  return (
    <div className="sb-notice-stack" data-sidebar-notice-stack="" data-behind={Math.min(rest.length, 2)}>
      <div className="sb-notice-ghost sb-notice-ghost-2" aria-hidden="true" />
      <div className="sb-notice-ghost sb-notice-ghost-1" aria-hidden="true" />
      <section className="sb-notice-card" key={top.id} aria-label={t(LABEL[top.family])}>
        <header className="sb-notice-head">
          <span className="sb-notice-tile" data-family={top.family} aria-hidden="true"><Icon size={13} strokeWidth={2} /></span>
          <span className="sb-notice-tag">{t(LABEL[top.family])}</span>
          <button type="button" className="sb-notice-close focus-visible:ring-2 focus-visible:ring-focus" aria-label={t("connectionNotice.dismiss")} onClick={top.dismiss}><X size={13} aria-hidden="true" /></button>
        </header>
        <h3 className="sb-notice-title" role="status">{top.title}</h3>
        {top.body && <p className="sb-notice-body">{top.body}</p>}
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

function RailNotices({ notices }: { notices: Notice[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const label = t("settings.section.notifications");
  usePopoverDismiss(open, root, () => setOpen(false));
  return (
    <div ref={root} className="relative flex justify-center">
      <button type="button" aria-label={label} title={label} aria-expanded={open}
        aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}
        className="grid size-9 place-items-center rounded-lg text-sidebar-ink hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus">
        <Bell size={17} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} role="region" aria-label={label} className="absolute bottom-0 left-full z-40 ml-2 w-64">
          <NoticeCards notices={notices} afterAction={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

export function SidebarNoticeStack({ rail }: { rail: boolean }) {
  const notices = useSidebarNotices();
  if (!notices.length) return null;
  return rail ? <RailNotices notices={notices} /> : <NoticeCards notices={notices} />;
}
