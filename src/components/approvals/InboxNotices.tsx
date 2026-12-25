// D-20261208-034, D-20261208-035, M-20261208-040: the app's reminders (what
// is new, what waits on the person, what needs fixing, a tip).
// [M-20261210-019] They are Inbox items now, each with its words, its action
// and its "closed" memory as before (M-20261209-042), counted by the sidebar's
// bell with the requests waiting on the person. [M-20261210-022] Only these
// stay in the sidebar's stack, as they were: the update ready and a failed
// update [D-20261210-037], the release notes, the server restarting or
// upgrading, the server unavailable, and Perspicax unreachable
// [D-20261210-038].
// One source (InboxNoticesSource, mounted once in the shell) computes them and
// publishes them (src/lib/inbox-notices.ts); the Inbox tray's Waiting tab lists
// its own as rows of its stack (InboxTrayRows.tsx, D-20261212-052), the sidebar
// stack draws the others. The requests waiting on the person
// are the Inbox's own list: no notice repeats them.
import { useContext, useEffect, useState } from "react";
import { CircleAlert, KeyRound, Lightbulb, Sparkles } from "lucide-react";
import { useConnectionNotice } from "@/lib/connection-notice";
import { limitLine, useEngineLimits } from "@/lib/limit-resets";
import { declinedUpdateNoticeId, dismissLimitNotice, dismissNotice, forgetNotice, readDismissals } from "@/lib/limit-notice-dismissals";
import { publishInboxNotices, type InboxNotice } from "@/lib/inbox-notices";
import { lostEngineAccessNoticeId, useLostEngineAccess } from "@/lib/lost-engine-access";
import { openModelWindow } from "@/lib/model-window";
import { useMyEngines } from "@/lib/perspicax-org";
import { useUpdaterState } from "@/lib/updater";
import { openUpdatePrompt, requestUpdateCheck } from "@/lib/update-prompt";
import { retryLiveEventsNow } from "@/lib/live-events";
import { hostedMember } from "@/lib/onboarding";
import { routineNewsRuns, type RoutineRun } from "@/lib/routines";
import { t } from "@/lib/i18n";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { canOpenPersonalHere, connectionNoticeText, openPersonal } from "../ConnectionNotice";
import { useWhatsNewNotice } from "../ReleaseNotesPrompt";
import { rememberSharedHintDismissed, sharedHintDismissed } from "../onboarding/SharedWorkspaceHint";
import { WelcomeViewerContext } from "../onboarding/welcome-viewer";

export const NOTICE_ICON = { wait: KeyRound, fix: CircleAlert, new: Sparkles, tip: Lightbulb } as const;

export const NOTICE_LABEL = {
  wait: "sidebar.notices.wait", fix: "sidebar.notices.fix",
  new: "sidebar.notices.new", tip: "sidebar.notices.tip",
} as const;

/** [D-20261211-016] A bot stopped by a refused engine access: which access
 * it lost, by the engine layer's own cause (the title names the bot). */
const LOST_ACCESS_CAUSE = {
  signed_out: "inbox.lostAccess.signedOut", plan_access: "inbox.lostAccess.planAccess", key_refused: "inbox.lostAccess.keyRefused",
} as const;

/** [M-20261216-008] The fix notice's runs: the same routine's runs in the
 * same state (acknowledged or not) are the same selection. */
const sameFailureRuns = (a: readonly RoutineRun[], b: readonly RoutineRun[]) =>
  a.length === b.length && a.every((run, index) => run.id === b[index]!.id && run.routineId === b[index]!.routineId
    && run.status === b[index]!.status && run.seenAt === b[index]!.seenAt);

function useNoticeSource(): InboxNotice[] {
  const dispatch = useStoreDispatch();
  const viewer = useContext(WelcomeViewerContext);
  const replay = useStoreSelector((state) => state.welcomeOpen);
  const limits = useEngineLimits();
  // #8516: one storage read per render, keyed by the person signed in now (an account switch keeps its own closings).
  const person = useStoreSelector((state) => state.config?.viewer?.principalId ?? null);
  const dismissed = readDismissals(person);
  const engines = useMyEngines();
  const update = useUpdaterState();
  // [M-20261216-008] the notice counts routines with news, not runs: a
  // routine the person acknowledged (seenAt on the server, from this notice's
  // close or the logs' marking) stays quiet through repeated failures; a
  // different routine, or one that succeeded since and failed again, is news.
  const failures = useStoreSelector((state) => routineNewsRuns(state.routineRuns), sameFailureRuns);
  const connection = useConnectionNotice();
  const lostAccess = useLostEngineAccess();
  const release = useWhatsNewNotice();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [tipSeen, setTipSeen] = useState(sharedHintDismissed);
  const hide = (id: string) => setHidden((before) => new Set([...before, id]));
  const notices: InboxNotice[] = [];
  if (connection) {
    const personal = connection.kind === "server_unreachable" && canOpenPersonalHere();
    const retry = connection.kind === "server_unreachable" || connection.kind === "perspicax_unreachable";
    // M-20261210-022, D-20261210-038: the server's state, including Perspicax unreachable, stays in the sidebar
    notices.push({ id: connection.kind, family: retry ? "fix" : "new", sidebar: true,
      title: connectionNoticeText(connection.kind), dismiss: connection.dismiss,
      action: personal ? { label: t("connectionNotice.openPersonal"), run: openPersonal }
        : retry ? { label: t("chat.retry"), run: retryLiveEventsNow } : undefined });
  }
  const persist = (id: string) => () => { dismissNotice(person, id); hide(id); };
  const failuresId = `routines:${failures.map((run) => run.id).sort().join(",")}`;
  if (failures.length && !dismissed.notice(failuresId)) {
    const id = failuresId;
    // [M-20261216-008] closing acknowledges those runs for the person
    // everywhere: the existing per-run mark-seen route stamps them seen on the
    // server, so the notice is gone on every device; the local patch carries
    // the acknowledgment until the server's frames arrive, so a repeated
    // failure of an acknowledged routine stays quiet.
    const routines = new Set(failures.map((run) => run.routineId)).size;
    notices.push({ id, family: "fix", title: t(routines === 1 ? "inbox.routines.problemsOne" : "inbox.routines.problems", { count: routines }),
      action: { label: t("routines.logs"), run: () => dispatch({ type: "showRoutines", section: "logs", runStatus: "problems" }) },
      dismiss: () => {
        for (const run of failures) {
          dispatch({ type: "markRoutineRunSeen", runId: run.id });
          dispatch({ type: "routineRunPatched", run: { ...run, seenAt: Date.now() } });
        }
        dismissNotice(person, id); hide(id);
      } });
  }
  for (const engine of engines ?? []) {
    if (engine.sharesSignInWith || (engine.myTurns !== "expired" && !engine.subscription?.expired
      && !engine.accounts?.some((account) => account.signedIn && account.expired))) continue;
    // [D-20261211-016] said once: the notice that names the bot this refused sign-in stopped speaks for it
    if (lostAccess.some((lost) => lost.cause === "signed_out" && lost.instanceId === engine.instanceId)) continue;
    const id = `account:${engine.instanceId}`;
    if (dismissed.notice(id)) continue;
    notices.push({ id, family: "wait", title: engine.displayName, body: t("providers.summary.reconnect"),
      action: { label: t("providers.do.signInAgain"), run: () => dispatch({ type: "toggleAppSettings", open: true, section: "providers" }) },
      dismiss: persist(id) });
  }
  // [D-20261211-016] one notice per bot and cause, with the action that fixes it: the provider settings for a
  // sign-in or a key (the page map sends "providers" to its place), the bot's model window when no sign-in can.
  for (const lost of lostAccess) {
    const id = lostEngineAccessNoticeId(lost);
    if (dismissed.notice(id)) continue;
    const providers = () => dispatch({ type: "toggleAppSettings", open: true, section: "providers" });
    notices.push({ id, family: "fix", title: t("inbox.lostAccess.title", { bot: lost.botName || t("access.thisBot"), engine: lost.engine }),
      body: t(LOST_ACCESS_CAUSE[lost.cause]), ...(lost.botId ? { botId: lost.botId } : {}),
      action: lost.cause === "plan_access" ? { label: t("access.chooseModel"), run: () => openModelWindow(lost.botId) }
        : lost.cause === "key_refused" ? { label: t("settings.group.connectedAccounts"), run: providers }
          : { label: t("engineConnect.reconnect", { name: lost.engine }), run: providers },
      dismiss: persist(id) });
  }
  for (const limit of limits) {
    // Closed per account and window, kept across refreshes and restarts (M-20261209-042); the id is the account.
    if (!limit.blocked || dismissed.limit(limit)) continue;
    const id = `limit:${limit.engine}`;
    notices.push({ id, family: "fix", title: limitLine(limit),
      action: { label: t("settings.section.usage"), run: () => dispatch({ type: "toggleAppSettings", open: true, section: "usage" }) },
      dismiss: () => { dismissLimitNotice(person, limit); hide(id); } });
  }
  const updateId = update?.status === "downloaded"
    ? declinedUpdateNoticeId(update.version)
    : update ? `update:${update.status}:${update.version ?? ""}` : "";
  if ((update?.status === "downloaded" || update?.status === "error") && !dismissed.notice(updateId)) {
    const ready = update.status === "downloaded";
    const id = updateId;
    // M-20261210-022, D-20261210-037: an update ready and a failed one both stay in the sidebar.
    // Closing either is kept for that version (the same record as Later). The next version is another id.
    notices.push({ id, family: ready ? "new" : "fix", sidebar: true,
      title: ready ? t("releaseNotes.readyTitle") : t("updates.problem.failedTitle"),
      body: ready ? t("releaseNotes.updateReady", { version: update.version ?? "" }) : undefined,
      action: { label: t(ready ? "releaseNotes.update" : "updates.problem.retry"),
        run: () => { hide(id); if (ready) openUpdatePrompt(); else requestUpdateCheck(); } },
      dismiss: persist(id) });
  }
  if (release) {
    notices.push({ id: `release:${release.version}`, family: "new", sidebar: true, title: t("releaseNotes.whatsNew", { version: release.version }),
      body: release.summary, thumb: release.thumb,
      action: { label: t(release.summary ? "releaseNotes.seeHighlights" : "releaseNotes.browseTitle"), run: release.open },
      dismiss: release.dismiss });
  }
  if (viewer && hostedMember(viewer) && !window.ogb?.remoteClient?.active && !tipSeen && !replay && !sharedHintDismissed()) {
    const dismiss = () => { rememberSharedHintDismissed(); setTipSeen(true); };
    notices.push({ id: "shared-workspace", family: "tip", title: t("onboarding.shared.title"),
      body: t("onboarding.shared.body"), action: { label: t("onboarding.spot.gotIt"), run: dismiss }, dismiss });
  }
  // An account connected again ends its reconnect dismissal; only a loaded list counts, never a reload gap.
  const connectedIds = JSON.stringify((engines ?? []).filter((engine) => !(engine.sharesSignInWith || engine.myTurns === "expired"
    || engine.subscription?.expired || engine.accounts?.some((account) => account.signedIn && account.expired))).map((engine) => engine.instanceId));
  useEffect(() => { for (const id of JSON.parse(connectedIds) as string[]) forgetNotice(person, `account:${id}`); }, [connectedIds, person]);
  // Remember dismissal only while the matching occurrence is present.
  const currentIds = JSON.stringify(notices.map((notice) => notice.id));
  useEffect(() => {
    const active = new Set<string>(JSON.parse(currentIds));
    setHidden((before) => {
      const remaining = new Set([...before].filter((id) => active.has(id)));
      return remaining.size === before.size ? before : remaining;
    });
  }, [currentIds]);
  return notices.filter((notice) => !hidden.has(notice.id));
}

/** Mounted once in the shell: computes the notices and hands them to the
 * bell and the Inbox, and the few the sidebar keeps to its stack. */
export function InboxNoticesSource() {
  const notices = useNoticeSource();
  useEffect(() => { publishInboxNotices(notices); });
  useEffect(() => () => publishInboxNotices([]), []);
  return null;
}
