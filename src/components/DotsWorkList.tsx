import { Cloud, Monitor } from "lucide-react";
import { useState } from "react";
import { turnStart } from "../../shared/turn-start";
import { lastWorkspace } from "../../shared/workspace-line";
import { taskHiddenFromSidebar } from "@/lib/bot-unread";
import { currentDesktop, myDevices, useDesktopBridgeStatus, type DesktopBridgeStatus } from "@/lib/desktop-bridge";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import { t } from "@/lib/i18n";
import { projectPlace } from "@/lib/project-place";
import { projectPlaceContext, threadProject } from "@/lib/project-view";
import { cachedDateFormat } from "@/lib/schedule-label";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { UiMovable, useUiCustomize } from "./ui-customize";
import { isEarlierSegment } from "@/lib/single-stream";
import { useShowThreads } from "@/lib/thread-preferences";
import { navigate } from "@/lib/view-transitions";
import { viewerActorId } from "@/lib/viewer";
import { botOpensTo, openBot, openBotThread, type Bot, type Task } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { attentionRowStatus } from "./SidebarBotActivity";
import { isArchived, isSnoozed, threadRecency } from "./SidebarThreadRow";
import { useBotThreadRowActions } from "./Sidebar.tsx-parts/useBotThreadRowActions";

function nextAutoGroup(bot: Bot, status: DesktopBridgeStatus | null, organization: boolean, wanted?: Task["autoStartPreference"]) {
  // Solo turns run on the host. Organization turns use the same order as
  // a message from the person, including the bot's own override.
  if (!organization) return "local";
  const devices = myDevices(status).flatMap(device => device.kind === "computer" && device.access ? [{
    key: device.key, online: device.online, access: device.access, lastSeenAt: device.lastSeenAt,
    localVm: status?.desktops.find(item => item.id === device.desktopId)?.capabilities?.localVm,
  }] : []);
  const turn = turnStart({
    organization, person: true, principal: true, forcedCloud: false, bot,
    worksOn: { auto: true }, pinned: false, wanted: () => wanted ?? null, kind: "asked",
    personOrder: status?.order ?? null, devices, sandboxConfigured: true,
    desktopConnected: () => Boolean(status?.connected && currentDesktop(status)),
    desktopUnattended: () => false, browserAvailable: true,
  });
  return autoGroup(turn.start?.target);
}

function autoGroup(target: Task["lastAutoPlace"] | null) {
  return target === "cloud" || target === "browser" ? "cloud" : "local";
}

export function dotsWork(bot: Bot, status: DesktopBridgeStatus | null, viewer: string, organization: boolean) {
  const context = projectPlaceContext(status, {}, viewer);
  const here = status?.devices?.find((device) => device.current && device.kind === "computer");
  // Only older bridges omit devices. A current session without a computer
  // must not inherit another computer just because it was online last.
  const desktop = status?.devices ? status.desktops.find((item) => item.id === here?.desktopId && item.online && item.access !== "never")
    : currentDesktop(status);
  const groups: Record<"local" | "cloud", Task[]> = { local: [], cloud: [] };
  let next: "local" | "cloud" | undefined;
  for (const task of bot.tasks ?? []) {
    if (taskHiddenFromSidebar(task, bot.id) || isArchived(task) || isSnoozed(task) || (task.closedBy && !task.busy)) continue;
    const project = task.projectId ? threadProject(bot, task.threadId)?.project : undefined;
    const place = projectPlace(task, { computer: bot.computer, host: bot.host, project }, context);
    if (place.kind === "auto") {
      // A disconnected computer is still where the conversation last ran.
      // The open thread receives activity before the next bot snapshot.
      const live = task.threadId === bot.threadId ? lastWorkspace(bot.messages ?? []) : null;
      const last = live ?? task.lastAutoPlace;
      const group = last ? autoGroup(last)
        : task.autoStartPreference ? nextAutoGroup(bot, status, organization, task.autoStartPreference)
        : (next ??= nextAutoGroup(bot, status, organization));
      groups[group].push(task);
      continue;
    }
    if (place.kind === "cloud") groups.cloud.push(task);
    if (place.kind !== "local" && place.kind !== "vm") continue;
    if ((organization || status) && (!status?.connected || !desktop)) continue;
    if (bot.host?.kind === "machine" && bot.host.deviceId !== desktop?.id) continue;
    if (project?.place?.device && !place.deviceKnown && project.place.device !== desktop?.id) continue;
    groups.local.push(task);
  }
  const recent = (a: Task, b: Task) => threadRecency(b) - threadRecency(a);
  groups.local.sort(recent);
  groups.cloud.sort(recent);
  return groups;
}

/** With one conversation a topic is a place inside it: a row scrolls there,
 * the live thread stays, and the row asked for is the one marked until the
 * person writes, leaves the chat or is taken somewhere else. */
function useTopicRows(bot: Bot, chat: boolean) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const focused = useStoreSelector((state) => state.focusMessage?.threadId);
  const { onSelect } = useBotThreadRowActions(bot);
  const userRow = bot.messages?.findLast((message) => message.role === "user")?.id;
  const [asked, setAsked] = useState<{ botId: string; home: string; threadId: string; userRow?: string } | null>(null);
  if (asked && (!chat || asked.botId !== bot.id)) setAsked(null);
  const marked = asked && asked.home === bot.threadId && asked.userRow === userRow && asked.threadId === focused
    ? asked.threadId : bot.threadId;
  function open(task: Task) {
    const home = botOpensTo(bot, false);
    const earlier = isEarlierSegment(bot.tasks, task.threadId, bot.threadId);
    // Threads shown, or a thread outside the stream: the row switches to it.
    if (showThreads || (!earlier && task.threadId !== home)) return onSelect(task);
    navigate(() => {
      setAsked({ botId: bot.id, home, threadId: task.threadId, userRow });
      if (earlier) return openBotThread(dispatch, bot, task.threadId, false);
      openBot(dispatch, bot, false, { landing: false });
      dispatch({ type: "focusMessage", threadId: home, messageId: "", segment: true });
    });
  }
  return { open, marked };
}

export function DotsWorkList({ bot, organization }: { bot: Bot; organization: boolean }) {
  const viewer = useStoreSelector((state) => viewerActorId(state.config));
  const queued = useStoreSelector((state) => state.pendingQueued);
  const chat = useStoreSelector((state) => state.activeView === "chat");
  const { open, marked } = useTopicRows(bot, chat);
  const ui = useUiCustomize();
  const layout = useUiLayout();
  const showDate = !(ui.active ? ui.draft : layout).zones.sidebar.hidden.includes("dots-work-date");
  const date = cachedDateFormat({ day: "numeric", month: "short", year: "numeric" });
  const Row = ui.active ? "div" : "button";
  const groups = dotsWork(bot, useDesktopBridgeStatus(), viewer, organization);
  return <div className="text-sm text-sidebar-ink">
    {(["local", "cloud"] as const).map((kind) => {
      if (!groups[kind].length) return null;
      const Icon = kind === "local" ? Monitor : Cloud;
      const title = kind === "local" ? t("sidebar.dots.local") : t("sidebar.dots.cloud");
      return <section key={kind} data-dots-work={kind} aria-label={title} className="mt-5 space-y-2">
        <h3 className="px-2 text-[13px] font-semibold text-sidebar-ink">{title}</h3>
        {groups[kind].map((task) => {
          const shownTitle = threadTitleForDisplay(task.title) || t("task.newShort");
          const status = attentionRowStatus({ ...task, queued: Boolean(queued[task.threadId]?.length) });
          const label = task.activity === "working" || (task.busy && task.activity !== "waiting-on-you" && !task.waitingForTeammates)
            ? t("sidebar.dots.active") : status.label;
          const at = threadRecency(task);
          return <Row key={task.threadId} type="button" title={shownTitle} onClick={ui.active ? undefined : () => open(task)}
            aria-current={chat && marked === task.threadId ? "page" : undefined}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus aria-[current=page]:bg-sidebar-hover">
            <Icon size={16} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate">{shownTitle}</span>
              {showDate && at > 0 && <UiMovable zoneId="sidebar" id="dots-work-date" label={t("approval.fact.date")} list={["dots-work-date"]}>
                <time dateTime={new Date(at).toISOString()} className="block text-xs text-sidebar-ink-secondary">{date.format(at)}</time>
              </UiMovable>}
            </span>
            {status.active && <span className="ml-auto shrink-0 whitespace-nowrap text-xs text-ink-secondary">{label}</span>}
          </Row>;
        })}
      </section>;
    })}
  </div>;
}
