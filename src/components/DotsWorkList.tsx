import { Cloud, Monitor } from "lucide-react";
import { turnStart } from "../../shared/turn-start";
import { lastWorkspace } from "../../shared/workspace-line";
import { taskHiddenFromSidebar } from "@/lib/bot-unread";
import { currentDesktop, myDevices, useDesktopBridgeStatus, type DesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { projectPlace } from "@/lib/project-place";
import { projectPlaceContext, threadProject } from "@/lib/project-view";
import { viewerActorId } from "@/lib/viewer";
import type { Bot, Task } from "@/state/store";
import { useStoreSelector } from "@/state/store-selector";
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

export function DotsWorkList({ bot, organization }: { bot: Bot; organization: boolean }) {
  const viewer = useStoreSelector((state) => viewerActorId(state.config));
  const queued = useStoreSelector((state) => state.pendingQueued);
  const chat = useStoreSelector((state) => state.activeView === "chat");
  const { onSelect } = useBotThreadRowActions(bot);
  const groups = dotsWork(bot, useDesktopBridgeStatus(), viewer, organization);
  return <div className="text-sm text-sidebar-ink">
    {(["local", "cloud"] as const).map((kind) => {
      if (!groups[kind].length) return null;
      const Icon = kind === "local" ? Monitor : Cloud;
      const title = kind === "local" ? t("sidebar.dots.local") : t("sidebar.dots.cloud");
      return <section key={kind} data-dots-work={kind} aria-label={title} className="mt-5 space-y-2">
        <h3 className="px-2 text-[13px] font-semibold text-ink-secondary">{title}</h3>
        {groups[kind].map((task) => {
          const status = attentionRowStatus({ ...task, queued: Boolean(queued[task.threadId]?.length) });
          const label = task.activity === "working" || (task.busy && task.activity !== "waiting-on-you" && !task.waitingForTeammates)
            ? t("sidebar.dots.active") : status.label;
          return <button key={task.threadId} type="button" title={task.title} onClick={() => onSelect(task)}
            aria-current={chat && bot.threadId === task.threadId ? "page" : undefined}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus aria-[current=page]:bg-sidebar-hover">
            <Icon size={16} className="shrink-0" aria-hidden="true" />
            <span className="truncate">{task.title || t("task.newShort")}</span>
            {status.active && <span className="ml-auto text-xs text-ink-secondary">{label}</span>}
          </button>;
        })}
      </section>;
    })}
  </div>;
}
