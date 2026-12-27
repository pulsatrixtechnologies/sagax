import { equalRows, peerBots } from "@/state/view-slices";
import { useShellSidebar } from "@/lib/shell-facts";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import {
  memo,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode, type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  Check,
  ChevronRight,
  ListFilter,
  Loader2,
  MoreHorizontal,
  Pin,
  Plus,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import {
  api,
  formatTime,
  visibleMessages,
  openBot,
  openBotThread,
  openNotificationTarget,
  type Bot,
  type Group,
  type Message,
} from "@/state/store";

import { viewerActorId } from "@/lib/viewer";

import { SidebarMascotAvatar, SidebarMascotProvider, useSidebarMascotState } from "./SidebarMascotAvatar";
import { mascotRowAnimated } from "@/lib/mascot-animate";
import { useBotUnread } from "./unread-notice";
import { cn } from "@/lib/cn";
import { VirtualRow } from "./VirtualRow";
import { CIRCLE_ICON, SIDEBAR_CIRCLE_BUTTON, SIDEBAR_RAIL_BARE_BUTTON } from "@/lib/circle-button";
import { searchMatchesThreads, useSearchDisclosure } from "@/lib/search-disclosure";
import { navigate } from "@/lib/view-transitions";
import { t } from "@/lib/i18n";
import { botShowsUnread } from "@/lib/bot-unread";
import { lastVisibleStepFailed } from "@/lib/mascot";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { usePrimaryBotAsRow } from "@/lib/primary-bot-style";
import { useOrgPeople } from "@/lib/perspicax-org";
import { peopleDmPeer } from "@/lib/people-dm";
import { BotRoleTag, PersonLabelTag } from "./LabelTag";
import { ListeningBadge } from "./ListeningCard";
import { LiveCallPill, LiveCallRowPill } from "./LiveCallPill";
import { PanelLeft } from "lucide-react";
import { PersonAvatar } from "./MessageAuthor";
import { useGroupPicture } from "@/hooks/use-group-picture";
import { botSharer } from "@/lib/bot-sharer";
import { botShareState, sameBotShareState } from "@/lib/bot-share-state";
import { BotShareIcon, botShareLabel } from "@/components/BotShareIcon";
import { presenceLabel, usePresence } from "@/lib/presence";
import { ConfirmDialog } from "./ConfirmDialog";
import { WorkingDots } from "./WorkingIndicator";
import { StatusDot } from "./StatusDot";
import { SidebarBotRowAvatar } from "./Sidebar.tsx-parts/SidebarBotRowAvatar";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { openCommandPalette } from "@/lib/command-palette-open";
import { APP_NAME } from "@/lib/app-links";
import { isMacPlatform, SHORTCUT_GROUPS, shortcutKeysForPlatform } from "@/lib/keyboard-shortcuts";
import { RenameTitle } from "./RenameTitle";
import { SIDEBAR_RAIL_WIDTH, type SidebarDensity } from "@/lib/sidebar-preferences";
import { botListItemPointerIntent } from "@/lib/sidebar-selection";
import { PulsatrixMark } from "./PulsatrixMark";

import { SidebarFoot, SidebarFootExtras, SidebarRailFoot } from "./SidebarFoot";
import { DotsWorkList } from "./DotsWorkList";
import { DOTS_LIST_DRESS, DotsDrawerPlaces, DotsListFolds, DotsListHead, useRailLayout } from "./DotsList";
import { useShowThreads, useThreadsMode } from "@/lib/thread-preferences";
import { openBotConversationActions } from "./thread-home";
import { useShowSidebarLogo } from "@/lib/sidebar-logo-preferences";
import { iconUnreadDotPosition } from "@/lib/bot-unread";
import { closedActivityLeftover, sidebarBotActivityTasks } from "./SidebarBotActivity";
import { groupMemberBots } from "@/lib/group-members";
import { moveRailFocus } from "@/lib/sidebar-rail";
import { readableError } from "@/lib/plain-error";

import {
  COMPOSE_DISMISS,
  useScrollFade,
  parseItemDrag,
  currentArchivableBot,
  botConfirmCopy,
  roomDeleteCopy,
  type BotConfirmKind,
} from "./Sidebar.tsx-parts/helpers";
import { groupPreview, preview, teammateWaitLine, waitingLine } from "./Sidebar.tsx-parts/preview";
import { TeammateWaitStatus } from "./Sidebar.tsx-parts/TeammateWaitStatus";
import { sidebarListedBots } from "./Sidebar.tsx-parts/sidebarListedBots";
import { TeamMenuItems } from "./Sidebar.tsx-parts/TeamMenuItems";
import type { MenuState } from "./Sidebar.tsx-parts/types";
import { useSidebarMultiSelect } from "./Sidebar.tsx-parts/useSidebarMultiSelect";
import { useSidebarUnreadPills } from "./Sidebar.tsx-parts/useSidebarUnreadPills";
import { useSidebarWidth } from "./Sidebar.tsx-parts/useSidebarWidth";
import { useSidebarSections, orgViewerId } from "./Sidebar.tsx-parts/useSidebarSections";
import { useSidebarSectionDnD } from "./Sidebar.tsx-parts/useSidebarSectionDnD";
import { useSidebarBotActions } from "./Sidebar.tsx-parts/useSidebarBotActions";
import { sidebarUnreadRows } from "./Sidebar.tsx-parts/sidebarUnreadRows";
import { useSidebarRoster } from "./Sidebar.tsx-parts/useSidebarRoster";
import { SidebarPinnedGrid } from "./Sidebar.tsx-parts/SidebarPinnedGrid";
import { SidebarPinnedTileRows } from "./Sidebar.tsx-parts/SidebarPinnedTileRows";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { NAME_DATE_COLUMN, nameDateRowPad, RowDate, RowEngineMark, useNameDateRows } from "./Sidebar.tsx-parts/RowMarks";
import { SidebarPinnedRows, TightRowBubble, TightRowTrail, tightActionRoom, tightRowState, tightTrailHasWords, tightUnreadDotPlace, TIGHT_ACTION, TIGHT_AVATAR, TIGHT_AVATAR_SLOT, TIGHT_DOT, TIGHT_ROW, TIGHT_ROW_ESTIMATE } from "./Sidebar.tsx-parts/SidebarTightRow";
import { SidebarSectionList } from "./Sidebar.tsx-parts/SidebarSectionList";
import { SidebarMultiSelectBar } from "./Sidebar.tsx-parts/SidebarMultiSelectBar";
import { SidebarOverlays } from "./Sidebar.tsx-parts/SidebarOverlays";
import { SidebarResizeHandle } from "./Sidebar.tsx-parts/SidebarResizeHandle";
import { PlacesSidebar, PlacesSidebarFoot } from "./PlacesSidebar";
import { MoveToTeamList } from "./Sidebar.tsx-parts/MoveToTeamList";
import { SidebarUnreadPillAbove, SidebarUnreadPillBelow } from "./Sidebar.tsx-parts/SidebarUnreadPills";
import { routineRunsWaiting } from "./parallel-approvals";
import { UiMovable, useUiCustomize, useUiZoneProps } from "@/components/ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import {
  mergeSidebarSections,
  orderedSidebarSections,
  sidebarComponentHidden,
  sidebarHeadOrder,
} from "@/lib/ui-layout/sidebar-order";
import { ProjectRosterViewer, waitsShownInProjects } from "./projects/project-attention";
import { projectPresentation, projectRosterPresentation } from "@/lib/project-presentation";
import { useProjectsOn } from "@/lib/project-view";
import { SidebarProjects } from "./projects/SidebarProjects";
import { BotContextMenu, openBotContextMenu } from "./Sidebar.tsx-parts/BotContextMenu";
import type { MemberMenuItem } from "./Sidebar.tsx-parts/RoomContextMenu";
import type { BulkThreadOwner } from "./Sidebar.tsx-parts/bulkThreadActions";
import { RoomContextMenu } from "./Sidebar.tsx-parts/RoomContextMenu";
import { BotThreadList, GroupThreadList, PersonThreadList, threadListIndent } from "./Sidebar.tsx-parts/ThreadLists";

export type { MenuState, BotConfirmKind, MemberMenuItem, BulkThreadOwner };
export { parseItemDrag, currentArchivableBot, botConfirmCopy, roomDeleteCopy, sidebarListedBots, TeamMenuItems, MoveToTeamList };
// The room and bot context menus, the bulk thread actions, the thread lists
// under a row and the archived bots panel live in their own modules
// (#9197); these re-exports keep every caller on its current import.
export { RoomContextMenu } from "./Sidebar.tsx-parts/RoomContextMenu";
export { memberMenuItems } from "./Sidebar.tsx-parts/RoomContextMenu";
export { BotContextMenu, BotDeleteMenuItem, archivedDeleteAllCopy } from "./Sidebar.tsx-parts/BotContextMenu";
export { botListedThreads, groupListedThreads, useBulkThreadActions } from "./Sidebar.tsx-parts/bulkThreadActions";
export { BotThreadList, GroupThreadList, PersonThreadList, threadListIndent } from "./Sidebar.tsx-parts/ThreadLists";
export { ArchivedBotRow, ArchivedBotsPanel } from "./Sidebar.tsx-parts/ArchivedBotsPanel";

/** The head's round buttons (search, New): the header's 36px circle ("...",
 * gear, close), painted from the sidebar's own tokens (fill, ring, glyph), the
 * glyph at CIRCLE_ICON like every round control (#4163), with the same focus
 * ring as its neighbours. The row is search and New; the sidebar collapses by its shortcut or by dragging the
 * edge narrower than the snap width (see `sidebarDragTarget`). */
export const SIDEBAR_HEAD_BUTTON = cn(
  SIDEBAR_CIRCLE_BUTTON,
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
);
/** Rail foot New (M-20261130-140): bare plus, no disc; search stays on the
 * wide sidebar head and ⌘K / Ctrl+K. */
export const SIDEBAR_RAIL_BARE_HEAD_BUTTON = SIDEBAR_RAIL_BARE_BUTTON;
/** The head's brand row: the chat header's height (ChatView's
 * `.content-topbar`: `min-h-[52px] py-2.5` around 36px circles, so 56px with
 * them centred at 28px), flush under the macOS inset strip (36px, the same
 * strip the chat column draws) and with no extra top margin elsewhere, so
 * the search and New circles sit on the same line as share and the panel
 * toggle on every platform. */
export const SIDEBAR_HEAD_ROW = "flex h-14 items-center justify-between gap-2 pl-4 pr-3";
/** The head inside the title bar (macOS inset lights or the browser's dots,
 * no logo): one row of the frame's shared header height
 * (`--app-topbar-height`, the chat header's and every docked panel's), so its
 * 36px circles sit as far under the window's top edge as every other round
 * control of the top row (owner, 2026-11-25, #5379), ending 16px from the
 * edge. */
export const SIDEBAR_TITLE_ROW = "flex h-(--app-topbar-height) items-center justify-between gap-2 pl-4 pr-4";

/** The palette chord as this platform spells it: "⌘K" on macOS, "Ctrl+K"
 * on Windows and Linux, for the search button's tooltip. */
export function paletteShortcutLabel(isMac: boolean = isMacPlatform()): string {
  const item = SHORTCUT_GROUPS.flatMap((group) => group.items).find((entry) => entry.id === "command-palette");
  const keys = item ? shortcutKeysForPlatform(item, isMac) : isMac ? ["⌘", "K"] : ["Ctrl", "K"];
  return keys.join(isMac ? "" : "+");
}

/** A small member stack identifies a group without turning it into a card;
 * the group's own picture replaces it once it has one (M-20261207-033). */
export function StackedMauses({ members, density, viewerId, picture }: { members: Bot[]; density: SidebarDensity; viewerId: string; picture?: string | null }) {
  const own = useGroupPicture(picture);
  // the faces of the stack share one of the page's live seats (shape-alive.ts)
  const stackId = useId();
  const stackSeat = useMemo(() => ({ share: `stack-${stackId}` }), [stackId]);
  const iconOnly = density === "icons";
  // Same footprint as a bot row's avatar (BotListItem: 28 compact, 36
  // comfortable, Grok Bot's) so group and bot names share one left edge.
  const slotSize = iconOnly ? "size-12" : density === "tight" ? "size-5" : density === "compact" ? "size-7" : "size-9";
  const singleSize = iconOnly ? 44 : density === "tight" ? TIGHT_AVATAR : density === "compact" ? 28 : 36;
  if (own.url || members.length <= 1) {
    const b = members[0];
    return (
      <div className={cn("flex shrink-0 items-center justify-center", slotSize)}>
        {own.url ? <PersonAvatar avatarUrl={own.url} initials="" size={singleSize} onError={own.failed} /> : b ? <SidebarMascotAvatar botId={b.id} bot={b} primary={isViewersPrimaryBot(b, viewerId)} primaryRingClassName="ring-sidebar" state="happy" size={singleSize} animated={false} /> : <Users size={24} className="text-sidebar-ink-secondary" />}
      </div>
    );
  }
  const shown = members.slice(0, 3);
  const face = iconOnly ? 22 : density === "tight" ? 12 : density === "compact" ? 16 : 20;
  const spots = shown.length === 2
    ? ["left-0 top-0.5", "right-0 bottom-0"]
    : ["left-0 top-0", "left-0 bottom-0", "right-0 bottom-0"];
  return (
    <div className={cn("relative shrink-0", iconOnly ? "size-10" : density === "tight" ? "size-5" : density === "compact" ? "size-7" : "size-9")}>
      {/* No outline ring: a ring in a fixed color reads as a dark border on
          hover and selected rows. The faces simply overlap. */}
      {shown.map((b, index) => (
        <span key={b.id} className={cn("absolute rounded-full", spots[index])}>
          <SidebarMascotAvatar botId={b.id} bot={b} primary={isViewersPrimaryBot(b, viewerId)} primaryRingClassName="ring-sidebar" state="idle" size={face} animated={false} seat={stackSeat} />
        </span>
      ))}
    </div>
  );
}

/** Personal section overlays may clone a record without changing a row. */
function sameSidebarRow<P extends object>(a: P, b: P): boolean {
  const keys = Object.keys(a) as (keyof P)[];
  return keys.length === Object.keys(b).length && keys.every((key) =>
    key === "bot" || key === "group" ? equalRows([a[key]], [b[key]]) : Object.is(a[key], b[key]));
}

export function GroupListItem({
  group,
  density,
  quiet = false,
  query = "",
  onMenu,
}: {
  group: Group;
  density: SidebarDensity;
  /** Quiet rows: name and status only (see sidebar-preferences). */
  quiet?: boolean;
  query?: string;
  onMenu: (menu: { groupId: string; x: number; y: number }) => void;
}) {
  const dispatch = useStoreDispatch();
  const state = useStoreSelector((current) => ({
    activeView: current.activeView,
    bots: peerBots(current),
    config: current.config,
    instances: current.instances,
    selectedId: current.selectedId,
  }), (a, b) => Object.is(a.activeView, b.activeView) && equalRows(a.bots, b.bots) && Object.is(a.config, b.config) && Object.is(a.instances, b.instances) && Object.is(a.selectedId, b.selectedId));
  const showThreads = useShowThreads();
  const selected = state.activeView === "chat" && state.selectedId === group.id;
  // a search opens this room only when it has a matching thread to show,
  // and clearing it puts the room back as it was (MOCA-293)
  const [threadsOpen, setThreadsOpen] = useSearchDisclosure(`group:${group.id}`, showThreads ? query ?? "" : "", searchMatchesThreads(query ?? "", group.tasks), selected);
  const wasSelected = useRef(selected);
  useEffect(() => {
    // Search can unmount the selected room. Only a new selection opens it;
    // remounting must preserve the person's remembered disclosure choice.
    if (showThreads && selected && !wasSelected.current) setThreadsOpen(true);
    wasSelected.current = selected;
  }, [selected, showThreads, setThreadsOpen]);
  // A room and a conversation with a person list their threads like a bot
  // does: under the row only in the sidebar location (the chat header's
  // thread button otherwise, never both), and once there is a list (a
  // second thread, or a person's folder) to open. So every row kind sits at
  // one inset in the header location, the avatar and the name aligned.
  const threadsMode = useThreadsMode();
  const inSidebar = threadsMode === "sidebar";
  const hasThreadList = inSidebar && (group.peopleDm
    ? (group.tasks?.length ?? 1) > 1 || (group.projects?.length ?? 0) > 0 || Boolean(query)
    : (group.tasks?.length ?? 1) > 1 || Boolean(query));
  const canCreateThread = !group.dm && !group.peopleDm && density !== "icons" && threadsMode !== "one";
  const expanded = !group.dm && threadsOpen && density !== "icons" && hasThreadList;
  // quiet rows keep the line only while the room reports work in progress
  const groupStatus = Boolean(group.busyBotId) || Boolean(group.working);
  const members = groupMemberBots(group, state.bots);
  const last = group.messages.at(-1);
  // A direct conversation with a person reads as that person.
  const orgPeople = useOrgPeople();
  const peer = peopleDmPeer(group, viewerActorId(state.config), orgPeople);
  const rowName = peer?.name ?? group.name;
  // The person's presence, also in the rail's accessible name (no text there).
  const peerPresence = usePresence(peer?.id);
  // No achievement title or points here: they live in the person panel.
  const nameDate = useNameDateRows(density !== "icons" && density !== "tight");
  const previewShown = density !== "tight" && !expanded && (!(quiet || nameDate) || groupStatus);
  return (
    <>
    <div className="group relative">
    <button
      data-sidebar-group-row={group.id}
      // with no thread list open, the row is the conversation being looked at
      aria-current={selected && !expanded ? "page" : undefined}
      onClick={() => navigate(() => dispatch({ type: "select", id: group.id }))}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu({ groupId: group.id, x: e.clientX, y: e.clientY });
      }}
      // the menu must be reachable without a pointer: Shift+F10, and the
      // dedicated ContextMenu key (whose native event carries no useful
      // coordinates) both open it centered on the row
      onKeyDown={(e) => {
        if (e.key !== "ContextMenu" && !(e.shiftKey && e.key === "F10")) return;
        e.preventDefault();
        const rect = e.currentTarget.getBoundingClientRect();
        onMenu({ groupId: group.id, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      }}
      className={cn(
        "relative flex w-full items-center text-left outline-none transition-colors duration-fast ease-out-quint focus-visible:ring-1 focus-visible:ring-accent/60",
        density === "icons" ? "justify-center rounded-lg px-1 py-1.5" : density === "tight" ? cn(TIGHT_ROW, tightActionRoom(false)) : density === "compact" ? "gap-2 rounded-lg py-1.5 pr-9" : "h-[54px] gap-2.5 rounded-[12px] py-2 pr-2",
        // The same box and inset as BotListItem (Grok Bot's 54px row), so
        // every row's avatar and name line up: a room or a person moves like
        // a bot row (#152), only in the sidebar location, where its chevron
        // sits.
        density !== "icons" && (inSidebar ? "pl-6" : "pl-2"),
        selected && !expanded ? "bg-sidebar-selected" : "hover:bg-sidebar-hover",
        nameDate && nameDateRowPad(showThreads),
      )}
      title={density === "icons" ? rowName : undefined}
      aria-label={density === "icons" ? [rowName, peerPresence ? presenceLabel(peerPresence) : null, groupStatus ? t("chat.activity.working") : null, group.unread ? t("task.unread") : null].filter(Boolean).join(" · ") : undefined}
      data-people-dm={peer ? peer.id : undefined}
    >
      {peer
        ? <span data-sidebar-row-avatar className={cn("flex shrink-0 items-center justify-center", density === "icons" ? "size-12" : density === "tight" ? "size-5" : density === "compact" ? "size-7" : "size-9")}><PersonAvatar avatarUrl={peer.avatarUrl} initials={peer.initials} size={density === "icons" ? 44 : density === "tight" ? TIGHT_AVATAR : density === "compact" ? 28 : 36} presenceId={peer.id} presenceRing="border-sidebar" /></span>
        : <span data-sidebar-row-avatar className="flex shrink-0"><StackedMauses members={members} density={density} viewerId={viewerActorId(state.config)} picture={group.avatarUrl} /></span>}
      <div data-sidebar-row-name className={cn("flex min-w-0 flex-1 flex-col gap-px", density === "icons" && "hidden", nameDate && NAME_DATE_COLUMN)}>
        <div className="flex items-baseline justify-between gap-2">
          <span className={cn("flex min-w-0 grow items-center gap-1.5 text-[14px] leading-5 text-sidebar-ink", (selected && !expanded) || group.unread ? "font-semibold" : "font-medium")}>
            <span className="min-w-0 truncate">{rowName}</span>
            {peer && !quiet && !nameDate && <PersonLabelTag principalId={peer.id} className="max-w-[46%] shrink" />}
          </span>
          {nameDate ? !expanded && <RowDate hasActions={canCreateThread} messages={group.messages} showThreads={showThreads} /> : selected && last && !expanded && <span className="shrink-0 text-[12px] leading-4 text-sidebar-ink-secondary">{formatTime(last.at)}</span>}
          {group.unread && <span className="sr-only">{t("task.unreadMany")}</span>}
        </div>
        {previewShown && <div className="flex items-center justify-between gap-2">
          <span className={cn("truncate text-[13px] leading-[18px]", group.unread ? "text-sidebar-ink" : "text-sidebar-ink-secondary")}>{groupPreview(group, state.bots, state.config, state.instances)}</span>
        </div>}
      </div>
      {density === "tight" && <TightRowTrail state={groupStatus && !expanded ? "working" : null} />}
      {density === "icons" && group.unread && (
        <span className="absolute bottom-1.5 right-1.5 size-2 rounded-full border border-sidebar bg-unread" />
      )}
      {/* the rail's only sign that the room is at work, like a bot's dot */}
      {density === "icons" && groupStatus && <StatusDot tone="success" testId="room-working-dot" className="absolute right-1.5 top-1.5" sizeClassName="size-3" />}
    </button>
    {density === "tight" && !expanded && <TightRowBubble name={rowName} role="" line={groupPreview(group, state.bots, state.config, state.instances)} unread={Boolean(group.unread)} />}
    {!group.dm && density !== "icons" && hasThreadList && <button type="button" aria-label={t(expanded ? "task.collapseNamed" : "task.expandNamed", { name: rowName })} aria-expanded={expanded}
      onClick={() => setThreadsOpen((open) => !open)} className="absolute left-0.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary outline-none hover:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60">
      <ChevronRight aria-hidden="true" size={12} className={cn("transition-transform", expanded && "rotate-90")} />
    </button>}
    {/* one conversation: no thread is made or opened from the row */}
    {canCreateThread && <button type="button" disabled={groupStatus} aria-label={t("task.newShort")} title={t(groupStatus ? "task.newBusy" : "task.newShort")}
      onClick={() => { setThreadsOpen(true); dispatch({ type: "newGroupTask", groupId: group.id }); }}
      className="pointer-events-none absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary opacity-0 hover:bg-sidebar-hover hover:text-sidebar-ink disabled:opacity-40 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-drawer:pointer-events-auto max-drawer:opacity-70 touch:pointer-events-auto touch:opacity-70 touch:disabled:opacity-40"><Plus size={14} /></button>}
    </div>
    {expanded && <div className={threadListIndent(density)}>{group.peopleDm
      ? <PersonThreadList group={group} name={rowName} selected={selected} density={density} query={rowName.toLowerCase().includes(query.toLowerCase()) ? "" : query} />
      : <GroupThreadList group={group} selected={selected} density={density} query={group.name.toLowerCase().includes(query.toLowerCase()) ? "" : query} />}</div>}
    </>
  );
}

const MemoGroupListItem = memo(GroupListItem, sameSidebarRow);

/** The bot's visible branch, worked out again only when its transcript or
 * active leaf changes, not on every change to the bot. */
function useVisibleMessages(bot: Bot): Message[] {
  const { messages, activeLeafId } = bot;
  return useMemo(() => visibleMessages({ messages, activeLeafId }), [messages, activeLeafId]);
}

export function BotListItem({
  bot,
  density,
  quiet = false,
  onMenu,
  startRename = false,
  onRenameStarted,
  onConversationOpen,
  selection,
  query = "",
  threads = true,
}: {
  bot: Bot;
  density: SidebarDensity;
  /** false: one line, never folded open on its threads (a layout that lists them apart, PlacesSidebar) */
  threads?: boolean;
  /** Multi-select: while `active`, a click toggles the row instead of opening it. */
  selection?: { active: boolean; selected: boolean; onToggle: () => void };
  query?: string;
  /** Quiet rows: name and status only (see sidebar-preferences). */
  quiet?: boolean;
  onMenu: (menu: MenuState) => void;
  startRename?: boolean;
  onRenameStarted?: () => void;
  onConversationOpen?: () => void;
}) {
  const dispatch = useStoreDispatch();
  const config = useStoreSelector((current) => current.config);
  const selected = useStoreSelector((current) => current.activeView === "chat" && current.selectedId === bot.id);
  const deleting = useStoreSelector((current) => current.deletingBots[bot.id] === true);
  const mascotMotion = useStoreSelector((current) => selected && current.mascotMotion?.botId === bot.id ? current.mascotMotion : null);
  const pendingQueued = useStoreSelector((current) => Object.fromEntries([bot.threadId, ...(bot.tasks ?? []).map((task) => task.threadId)].map((id) => [id, current.pendingQueued[id]])), shallowEqual);
  const instances = useStoreSelector((current) => current.instances.filter((instance) => instance.instanceId === bot.modelSelection.instanceId), shallowEqual);
  const showThreads = useShowThreads();
  const remoteClient = typeof window !== "undefined" && window.ogb?.remoteClient?.active === true;
  const [renaming, setRenaming] = useState(false);
  // Settings > Conversation threads (useThreadsMode), one reader for the
  // row: "sidebar" folds the bot open on its threads (a chevron, the choice
  // remembered per bot); "header" and "one" draw one line per bot, nothing
  // under it and no chevron.
  const threadsMode = useThreadsMode();
  const iconOnly = density === "icons";
  const comfortable = density === "comfortable";
  const tight = density === "tight";
  useEffect(() => {
    if (iconOnly) setRenaming(false);
  }, [iconOnly]);
  // Grok Bot's row (comfortable): 54px tall, 8px padding, 10px corners, a
  // 36px portrait 8px from the name. Compact and the rail keep theirs.
  const avatarSize = iconOnly ? 36 : tight ? TIGHT_AVATAR : density === "compact" ? 28 : 36;
  // the visible branch, so a version switch changes the row with the chat
  const visible = useVisibleMessages(bot);
  const mascotState = useSidebarMascotState(bot, visible);
  // the row's failed-step signal, from the same visible branch as the rest
  // of the row: a failure on a branch the row is not showing is no news
  const failedStep = lastVisibleStepFailed(visible, botShowsUnread(bot));
  const title = (bot.title ?? "").trim();
  const inSidebar = threads && threadsMode === "sidebar" && !iconOnly;
  const [threadsOpen, setThreadsOpen] = useSearchDisclosure(`bot:${bot.id}`, inSidebar ? query : "", searchMatchesThreads(query, bot.tasks, bot.projects), true);
  const threadsListed = inSidebar && threadsOpen;
  const nameDate = useNameDateRows(!iconOnly && !tight);
  const rowClass = cn(
    "flex items-center text-left outline-none transition-colors duration-fast ease-out-quint focus-visible:ring-1 focus-visible:ring-accent/60",
    iconOnly
      // Grok Bot's rail: a 54px square, 9px around the 36px portrait,
      // 12px corners (the owner's configuration, #4093)
      ? "mx-auto h-[54px] w-[54px] shrink-0 justify-center rounded-[12px] p-[9px]"
      // the row: 10px from the portrait to the text, 12px corners
      : cn("w-full", comfortable
        ? "h-[54px] gap-2.5 rounded-[12px] py-2 pl-2 pr-2"
        : tight ? TIGHT_ROW : "gap-2 rounded-lg py-1.5 pl-2 pr-9",
        // room for the chevron, at the inset a room's row has there
        inSidebar && "pl-6"),
    // room for New thread and the "..." while they show (hover, focus, touch,
    // and the drawer below ~420: the full sidebar starts at 704px now, #4093)
    !iconOnly && !selection?.active && (tight ? tightActionRoom(showThreads) : nameDate ? nameDateRowPad(showThreads) : "group-hover:pr-[64px] group-focus-within:pr-[64px] max-drawer:pr-[64px] touch:pr-[64px]"),
    // room for the selection check
    !iconOnly && selection?.active && "pr-9",
    // The Primary Bot is called out by the star on its avatar, not by
    // tinting the whole row.
    // folded open on its threads, the thread on screen carries the one
    // highlight (BotThreadList), as a room's does
    (selected && !threadsListed) || selection?.selected ? "bg-sidebar-selected" : "hover:bg-sidebar-hover",
  );
  const activityTasks = sidebarBotActivityTasks(bot, pendingQueued);
  // #5011: a closed thread can still carry "working" or "waiting on you"
  // after nothing is running. That leftover is not the bot's live state.
  // A thread picked back up is busy, so it still counts.
  const liveTasks = bot.tasks ?? [];
  const leftoverOnly = liveTasks.some((task) => closedActivityLeftover(task))
    && liveTasks.every((task) => closedActivityLeftover(task) || !(task.busy || task.activity === "working" || task.activity === "waiting-on-you"));
  // #2082: a routine run (a proactive wake included) that waits on the
  // person counts too: its question lives in the run, not over the chat,
  // and the bot-wide activity leaves runs out.
  const needsAnswer = (!leftoverOnly && bot.activity === "waiting-on-you") || activityTasks.some((task) => task.activity === "waiting-on-you")
    || routineRunsWaiting(bot).length > 0;
  const projectViewer = useContext(ProjectRosterViewer);
  const waiting = needsAnswer && !waitsShownInProjects(bot, projectViewer, activityTasks);
  // Real work in a sibling still outranks an idle coordination wait.
  const working = !needsAnswer && ((!leftoverOnly && Boolean(bot.busy)) || activityTasks.some((task) => task.busy || task.activity === "working"));
  // A routine run is shown in Automations, not in the sidebar: while the bot's
  // open thread is only a run's thread, its work keeps the mascot dot but
  // leaves the row's status line alone.
  const routineOnlyWork = working && Boolean(bot.tasks?.some((task) => task.threadId === bot.threadId && task.routineRunId))
    && !activityTasks.some((task) => task.busy || task.activity === "working");
  const lineWorking = working && !routineOnlyWork;
  const previewBot: Bot = needsAnswer && !waiting ? { ...bot, activity: "idle", busy: false }
    : routineOnlyWork ? { ...bot, busy: false } : bot;
  const teammateWait = !waiting && !working && (Boolean(bot.waitingForTeammates) || activityTasks.some((task) => Boolean(task.waitingForTeammates)));
  const queued = activityTasks.some((task) => task.queued);
  const { unread, noticing } = useBotUnread(bot);
  // quiet rows drop the last-message preview but keep a line that reports
  // something happening now; an idle bot is just its name
  const statusLine = deleting || lineWorking || waiting || teammateWait || queued;
  const primary = isViewersPrimaryBot(bot, orgViewerId({ config }));
  const sharer = botSharer(bot, orgViewerId({ config }), useOrgPeople());
  // #2615: the viewer's own bot that reaches someone else, marked after its
  // name ("Shared with others", or "Partially shared" through a group).
  const share = useStoreSelector((current) => botShareState(bot, current.groups, orgViewerId({ config })), sameBotShareState);
  const dotSize = iconOnly ? "size-3" : tight ? TIGHT_DOT : "size-2.5";
  // the tight list (#7338): the state at the end of the line, the last message in the row's bubble
  const tightState = tightRowState(tight, { deleting, working: lineWorking, waiting, teammate: teammateWait, queued });
  const tightLine = !tight ? "" : deleting ? t("sidebar.bot.deletingRow") : lineWorking ? t("sidebar.preview.working") : waiting ? waitingLine(bot) : teammateWait ? teammateWaitLine(bot) : queued ? t("task.queued") : preview(previewBot, visible, instances);
  const showRowActions = !renaming && !deleting && !iconOnly && !selection?.active;
  const trailingDot = showRowActions && unread;
  const body = (
    <>
      {/* flex, not inline: an inline wrapper adds a baseline gap under the
          avatar and makes the row taller than before the presence dot. */}
      {/* #5404: the drawing stops 1px short of the name (the gap: 10px comfortable, 8px compact); a
          live mascot's ribbons (done, working) swing wider than its body and crossed the first letters */}
      <SidebarBotRowAvatar bot={bot} primary={primary} size={avatarSize} iconOnly={iconOnly} dotSize={dotSize} sharer={sharer}
        slotClassName={tight ? TIGHT_AVATAR_SLOT : undefined} style={iconOnly ? undefined : { clipPath: `inset(-100% ${comfortable ? -9 : -7}px)` }}
        title={iconOnly || tight ? undefined : [bot.name, title].filter(Boolean).join("\n")}
        mascot={{ ...mascotState, motion: mascotMotion?.kind ?? "none", motionKey: mascotMotion?.nonce ?? 0, animated: mascotRowAnimated(bot, pendingQueued, mascotMotion?.kind, noticing) }}
        signals={{ working, waiting, teammateWait, teammateLabel: teammateWait ? teammateWaitLine(bot) : "", queued, failed: failedStep }} />
      <div data-sidebar-row-name className={cn("flex min-w-0 flex-1 flex-col gap-px", iconOnly && "hidden", nameDate ? NAME_DATE_COLUMN : trailingDot && !tightState && cn("mr-4 group-hover:mr-0 group-focus-within:mr-0", !tight && "max-drawer:mr-0 touch:mr-0"))}>
        <div data-sidebar-bot-title className="flex min-w-0 items-center gap-1">
          <span className="flex min-w-0 shrink items-center gap-1 text-[14px] font-medium leading-5 text-sidebar-ink">
            {bot.pinned && !tight && !nameDate && <Pin size={12} className="shrink-0 text-sidebar-ink-secondary" />}
            <RenameTitle
              key={iconOnly ? "icons" : "expanded"}
              value={bot.name}
              onCommit={(name) => {
                if (remoteClient) {
                  void api(`/api/bots/${bot.id}/profile`, { method: "PATCH", body: JSON.stringify({ name }) })
                    .then(({ bot: updated }) => dispatch({ type: "botPatched", bot: updated }))
                    .catch((cause) => dispatch({ type: "error", message: readableError(cause) }));
                } else {
                  dispatch({ type: "updateBot", botId: bot.id, patch: { name } });
                }
              }}
              onEditingChange={(editing) => {
                setRenaming(editing);
                if (!editing) onRenameStarted?.();
              }}
              forceEditing={startRename}
              className="min-w-0 truncate"
              inputClassName="w-full rounded bg-inset px-1 py-0.5 text-[14px] font-medium"
            />
          </span>
          {share && !renaming && <BotShareIcon state={share} />}
          {title && !renaming && !nameDate && !tightTrailHasWords(tightState) && <BotRoleTag text={title} className={tight ? "min-w-0" : undefined} />}
          {!iconOnly && !renaming && !nameDate && instances[0] && bot.modelSelection.model && <RowEngineMark model={bot.modelSelection.model} instance={instances[0]} />}
          {!renaming && <ListeningBadge botId={bot.id} />}
          {!renaming && <LiveCallRowPill botId={bot.id} />}
          {nameDate && !renaming && <RowDate hasActions={showRowActions} messages={visible} showThreads={showThreads} />}
          {unread && <span className="sr-only">{t("task.unreadMany")}</span>}
        </div>
        {tight ? <span className="sr-only" role={statusLine ? "status" : undefined}>{tightLine}</span> : (!(quiet || nameDate) || statusLine) && <div className="flex min-h-[18px] min-w-0 items-center gap-1">
          {deleting ? (
            <span role="status" className="flex min-w-0 items-center gap-1.5 truncate text-[13px] leading-[18px] text-sidebar-ink-secondary">
              <Loader2 size={12} className="shrink-0 animate-spin" />
              {t("sidebar.bot.deletingRow")}
            </span>
          ) : (
            <span className="flex min-h-[18px] min-w-0 items-center gap-1.5 truncate text-[13px] leading-[18px] text-sidebar-ink-secondary">
              {lineWorking ? (
                // the same typing dots as the chat header; sized to the text's
                // line box so the row does not jump when work starts or ends
                // Reduce motion (#4589): still dots read as a "more options"
                // menu, so the words take their place (styles.css)
                <span className="flex h-[18px] items-center" role="status" data-sidebar-working="" title={t("sidebar.preview.working")}>
                  <WorkingDots size={3.5} className="sidebar-working-dots" />
                  <span className="sidebar-working-text truncate" aria-hidden="true">{t("sidebar.preview.working")}</span>
                  <span className="sr-only">{t("sidebar.preview.working")}</span>
                </span>
              ) : (
                // #6031: "Waiting on Geo" is itself the way to Geo's conversation
                teammateWait ? <TeammateWaitStatus bot={bot} showThreads={showThreads} onOpen={onConversationOpen} />
                  : <span dir="auto" className="truncate">{waiting ? waitingLine(bot) : queued ? t("task.queued") : preview(previewBot, visible, instances)}</span>
              )}
            </span>
          )}
        </div>}
      </div>
      {tight && !renaming && <TightRowTrail state={tightState} beforeDot={trailingDot} teammate={<TeammateWaitStatus bot={bot} showThreads={showThreads} onOpen={onConversationOpen} />} />}
    </>
  );
  const onContextMenu = (event: React.MouseEvent) => {
    openBotContextMenu(onMenu, bot.id, event);
  };
  // With threads hidden, use the server's main thread when available.
  // Older servers fall back to the latest conversation (see thread-home.ts).
  const openConversation = () => navigate(() => {
    // 2026-11-09: a bot that waits on the person opens on the card it waits
    // on, wherever in the conversation it sits (openNotificationTarget, #2909)
    if (needsAnswer && bot.waitingOn) openNotificationTarget(dispatch, { botId: bot.id, threadId: bot.waitingOn.threadId, cardId: bot.waitingOn.messageId }, { bots: [bot], groups: [] }, showThreads, { runDetail: false });
    // M-20261207-029: a bot waiting on a teammate opens itself, as any row
    // does; its "Waiting on Geo" line is the way to Geo (TeammateWaitStatus)
    else if (showThreads || bot.mainThreadId) openBot(dispatch, bot, showThreads);
    else for (const action of openBotConversationActions(bot, showThreads)) dispatch(action);
    onConversationOpen?.();
  });
  const onSelect = (event: React.MouseEvent) => {
    if (renaming) return;
    // Cmd/Ctrl-click starts a selection; once one is open, a click joins it.
    if (selection && (selection.active || event.metaKey || event.ctrlKey || event.shiftKey)) {
      event.preventDefault();
      selection.onToggle();
      return;
    }
    const insideRenameInput = event.target instanceof HTMLInputElement;
    if (botListItemPointerIntent(event.type, insideRenameInput) === "select") openConversation();
  };

  const row = (
    <div className={cn("group relative", tight && TIGHT_ACTION)} title={iconOnly ? [bot.name, (bot.title ?? "").trim(), share && botShareLabel(share)].filter(Boolean).join("\n") : undefined}>
      {/* Keep this wrapper mounted while RenameTitle swaps its label for an
          input. Replacing the wrapper tree remounts RenameTitle, loses its
          editing state, and leaves the row stuck in rename mode. Omitting
          role=button also keeps the input visible to assistive technology. */}
      <div
        role={renaming ? undefined : "button"}
        tabIndex={renaming ? undefined : 0}
        aria-label={
          !renaming && iconOnly
            ? deleting
              ? t("sidebar.bot.deletingAria", { name: bot.name })
              : `${bot.name}${share ? ` · ${botShareLabel(share).replace("\n", ", ")}` : ""}${waiting ? ` · ${waitingLine(bot)}` : working ? ` · ${t("chat.activity.working")}` : teammateWait ? ` · ${teammateWaitLine(bot)}` : queued ? ` · ${t("task.queued")}` : ""}${unread ? ` · ${t("task.unread")}` : ""}${mascotState.stepFailed ? ` · ${t("sidebar.stepFailed")}` : ""}`
            : undefined
        }
        aria-busy={deleting || undefined}
        aria-current={selected && !threadsListed && !renaming && !selection?.active ? "page" : undefined}
        aria-pressed={selection?.active ? selection.selected : undefined}
        data-sidebar-bot-row={bot.id}
        data-sidebar-unread={unread ? "" : undefined}
        onClick={onSelect}
        onKeyDown={(event) => {
          if (renaming) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            if (selection?.active) { selection.onToggle(); return; }
            openConversation();
          }
        }}
        onContextMenu={onContextMenu}
        className={rowClass}
      >
        {body}
      </div>
      {tight && !renaming && !deleting && <TightRowBubble name={bot.name} role={title} line={tightLine} unread={unread} />}
      {trailingDot && (
        <span data-sidebar-unread-dot aria-hidden="true" className={cn("absolute right-2 top-1/2 size-2 -translate-y-1/2 rounded-full bg-unread pointer-events-none transition-opacity", nameDate && statusLine && "top-[17px]", tight ? `group-hover:opacity-0 group-focus-within:opacity-0 touch:opacity-0 ${tightUnreadDotPlace(showThreads)}` : "group-hover:opacity-0 group-focus-within:opacity-0 max-drawer:opacity-0 touch:opacity-0")} />
      )}
      {selection?.active && !renaming && (
        <span data-sidebar-select-mark aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 flex size-[18px] -translate-y-1/2 items-center justify-center rounded-full border", iconOnly ? "right-1 top-3" : "right-3", selection.selected ? "border-accent bg-accent text-accent-ink" : "border-sidebar-ink-secondary/60")}>
          {selection.selected && <Check size={12} strokeWidth={3} />}
        </span>
      )}
      {!renaming && iconOnly && unread && (
        <span data-sidebar-unread-icon className={cn("pointer-events-none absolute size-2 rounded-full border border-sidebar bg-unread", iconUnreadDotPosition(Boolean(primary || sharer)))} />
      )}
      {showRowActions && <>
        {/* direct New thread, beside the "..." (2026-10-15) */}
        {showThreads && <button type="button" data-sidebar-bot-new-thread={bot.id} aria-label={t("task.newShort")} title={t("task.newShort")}
          onClick={() => { if (inSidebar) setThreadsOpen(true); dispatch({ type: "newTask", botId: bot.id }); }}
          className="pointer-events-none absolute right-8 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary opacity-0 hover:bg-sidebar-hover hover:text-sidebar-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-drawer:pointer-events-auto max-drawer:opacity-70 touch:pointer-events-auto touch:opacity-70"><Plus size={14} /></button>}
        <button type="button" aria-label={t("sidebar.bot.actions", { name: bot.name })} title={t("sidebar.bot.actions", { name: bot.name })} aria-haspopup="menu" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onMenu({ botId: bot.id, x: rect.left, y: rect.bottom }); }}
          className="pointer-events-none absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary opacity-0 hover:bg-sidebar-hover hover:text-sidebar-ink group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 max-drawer:pointer-events-auto max-drawer:opacity-70 touch:pointer-events-auto touch:opacity-70"><MoreHorizontal size={15} /></button>
      </>}
      {deleting && iconOnly && (
        <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-card p-1 text-ink-secondary">
          <Loader2 size={12} className="animate-spin" />
        </span>
      )}
      {inSidebar && !renaming && <button type="button" data-sidebar-bot-threads-toggle={bot.id}
        aria-label={t(threadsOpen ? "task.collapseNamed" : "task.expandNamed", { name: bot.name })} aria-expanded={threadsOpen}
        onClick={() => setThreadsOpen((open) => !open)}
        className="absolute left-0.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded text-sidebar-ink-secondary outline-none hover:text-sidebar-ink focus-visible:ring-1 focus-visible:ring-accent/60">
        <ChevronRight aria-hidden="true" size={12} className={cn("transition-transform", threadsOpen && "rotate-90")} />
      </button>}
    </div>
  );

  // "sidebar": the bot's threads under its row while it is open, the one on
  // screen highlighted. "header" and "one": nothing under the row, of any
  // kind; an unread thread adds to the row's count (botUnreadCount).
  if (!threadsListed) return row;
  return <>
    {row}
    <div className={threadListIndent(density)}>
      <BotThreadList bot={bot} selected={selected} density={density} query={bot.name.toLowerCase().includes(query.toLowerCase()) ? "" : query} />
    </div>
  </>;
}

const MemoBotListItem = memo(BotListItem, sameSidebarRow);

/* Sidebar rows are virtualized (#2755): a bot, a room or a thread far from
   the visible part of the list keeps its height and drops its content, so a
   density change (the sidebar opening or closing) and every store update
   re-render only the rows in sight. They draw on their first render, so the
   list never paints an empty row; the open one always keeps its content. */
const SIDEBAR_ROW_ESTIMATE = 44;

function VirtualBotListItem(props: ComponentProps<typeof BotListItem>) {
  const selected = useStoreSelector((current) => current.selectedId === props.bot.id);
  const { unread } = useBotUnread(props.bot);
  return <VirtualRow rowKey={`bot:${props.density ?? "comfortable"}:${props.bot.id}`} initiallyShown eager={selected || Boolean(props.startRename) || Boolean(props.selection?.active)}
    estimate={props.density === "tight" ? TIGHT_ROW_ESTIMATE : SIDEBAR_ROW_ESTIMATE} heldAttributes={{ "data-sidebar-bot-row": props.bot.id, "data-sidebar-unread": unread ? "" : undefined }}>
    <MemoBotListItem {...props} />
  </VirtualRow>;
}

function VirtualGroupListItem(props: ComponentProps<typeof GroupListItem>) {
  const selected = useStoreSelector((current) => current.selectedId === props.group.id);
  return <VirtualRow rowKey={`room:${props.density ?? "comfortable"}:${props.group.id}`} initiallyShown eager={selected} estimate={props.density === "tight" ? TIGHT_ROW_ESTIMATE : SIDEBAR_ROW_ESTIMATE}>
    <MemoGroupListItem {...props} />
  </VirtualRow>;
}

/** A named team's context menu: add bots, rename, share the whole team,
 * delete. Exported for a markup test. */

function RoomMenuSlot({
  actions,
  sidebarRef,
}: {
  actions: ReturnType<typeof useSidebarBotActions>;
  sidebarRef: RefObject<HTMLElement | null>;
}) {
  return (
    <RoomContextMenu
      menu={actions.roomMenu}
      onClose={() => actions.setRoomMenu(null)}
      onMoveToSection={(groupId) => {
        if (!actions.roomMenu) return;
        actions.setRoomSectionPicker({ groupId, x: actions.roomMenu.x, y: actions.roomMenu.y });
      }}
      onDelete={(groupId) => {
        sidebarRef.current?.focus();
        actions.setDeletingRoomId(groupId);
      }}
      onLeave={(groupId) => {
        sidebarRef.current?.focus();
        actions.setLeavingRoomId(groupId);
      }}
    />
  );
}

export function Sidebar({ open, onClose, onCompose, composeOpen = false }: {
  open: boolean;
  onClose: () => void;
  /** Opens or closes the main-column To: picker. Navigation closes it too. */
  onCompose?: () => void;
  composeOpen?: boolean;
}) {
  const storeDispatch = useStoreDispatch();
  const state = useStoreSelector((current) => ({
    activeView: current.activeView,
    bots: current.bots,
    groups: current.groups,
    config: current.config,
    instances: current.instances,
    pendingQueued: current.pendingQueued,
    sections: current.sections,
    selectedId: current.selectedId,
  }), (a, b) => Object.is(a.activeView, b.activeView) && equalRows(a.bots, b.bots) && equalRows(a.groups, b.groups) && Object.is(a.config, b.config) && Object.is(a.instances, b.instances) && Object.is(a.pendingQueued, b.pendingQueued) && Object.is(a.sections, b.sections) && Object.is(a.selectedId, b.selectedId));
  const listFade = useScrollFade();
  const dispatch: typeof storeDispatch = (action) => {
    storeDispatch(action);
    if (composeOpen && COMPOSE_DISMISS.has(action.type)) onCompose?.();
  };
  const showThreads = useShowThreads();
  const showLogo = useShowSidebarLogo();
  // the Claude layout's column (interface presets, lot D3a): its own head, list and foot row in this frame
  const layout = useInterfaceLayout();
  const places = layout.left === "places";
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const { capabilities, sidebarInStrip } = useDesktopCapabilities();
  const sidebarRef = useRef<HTMLElement>(null);
  const width = useSidebarWidth({ sidebarRef });
  const { density: ownDensity, viewport, autoRail, sidebarWidth, quietRows, setSidebarCollapsed } = width;
  // the Dots layout's list beside its rail (lot D5a, DotsList.tsx): one line per bot, its own head and folds, its account row in the rail
  const railLayout = useRailLayout();
  const railList = railLayout && viewport !== "phone";
  const workBot = railList && viewport === "wide" ? state.bots.find((bot) => bot.id === state.selectedId && !bot.hidden) : undefined;
  const density = railList ? "tight" : ownDensity;
  useShellSidebar(sidebarRef, density === "icons", showLogo);
  const multi = useSidebarMultiSelect({ state, density });
  const unread = useSidebarUnreadPills({ listRef: listFade.ref, state, selecting: multi.selecting });
  const actions = useSidebarBotActions({ state, dispatch, showThreads, open, onClose, remoteClient });
  const sections = useSidebarSections({
    state,
    dispatch,
    remoteClient,
    sidebarRef,
    setTeamFeedback: actions.setTeamFeedback,
  });
  const roster = useSidebarRoster({
    state,
    layoutBots: sections.layoutBots,
    layoutGroups: sections.layoutGroups,
    layoutSections: sections.layoutSections,
    orgMode: sections.orgMode,
    sidebarHidden: sections.sidebarHidden,
    sectionOrder: sections.sectionOrder,
    remoteClient,
    onShowArchived: () => dispatch({ type: "showArchivedBots" }),
  });
  const primaryAsRow = usePrimaryBotAsRow();
  // The layout's pinned bots (lot D6, #8351): `rows` (the grok layout) keeps
  // the Primary Bot's tile and draws the other pinned bots as rows; the rail
  // and the tight list keep their own.
  const pinnedRows = layout.pinnedAs === "rows" && density !== "icons" && density !== "tight";
  const primaryRow = primaryAsRow && density !== "icons"
    ? roster.pinnedBots.find((bot) => isViewersPrimaryBot(bot, roster.viewerId)) ?? null
    : null;
  const dnd = useSidebarSectionDnD({
    density,
    q: roster.q,
    sectionIds: roster.sectionIds,
    sectionOrder: sections.sectionOrder,
    setSectionOrder: sections.setSectionOrder,
    collapsedSections: sections.collapsedSections,
    setCollapsedSections: sections.setCollapsedSections,
    assignSection: sections.assignSection,
  });

  const searchTitle = `${t("sidebar.search")} (${paletteShortcutLabel()})`;
  const macInset = capabilities.windowChrome === "mac-inset";
  const browser = capabilities.host.label === "Browser";
  // Search and New ride in the title bar when there is one and no brand row.
  const titleBarHead = (macInset || browser) && !showLogo;
  const { accountPlaces, archivedBots } = roster;
  // The head's round buttons are Collapse sidebar, search and New (the bot
  // panel toggle lives at the right end of the chat header). Collapse is the
  // wide sidebar's way back to the rail (#5017). The rail foot (M-20261130-140)
  // keeps only a bare New; search stays on the wide head and ⌘K / Ctrl+K.
  const searchButton = (
    <button
      type="button"
      data-sidebar-search
      onClick={openCommandPalette}
      aria-label={t("sidebar.searchAria")}
      aria-keyshortcuts={isMacPlatform() ? "Meta+K" : "Control+K"}
      title={searchTitle}
      className={SIDEBAR_HEAD_BUTTON}
    >
      <Search {...CIRCLE_ICON} aria-hidden="true" />
    </button>
  );
  const newButton = (
    <button
      type="button"
      onClick={() => onCompose?.()}
      aria-expanded={composeOpen}
      aria-label={t("sidebar.new")}
      title={t("sidebar.new")}
      data-sidebar-new
      className={SIDEBAR_HEAD_BUTTON}
    >
      <Plus {...CIRCLE_ICON} aria-hidden="true" />
    </button>
  );
  const railNewButton = (
    <button
      type="button"
      onClick={() => onCompose?.()}
      aria-expanded={composeOpen}
      aria-label={t("sidebar.new")}
      title={t("sidebar.new")}
      data-sidebar-new
      data-sidebar-rail-bare=""
      className={SIDEBAR_RAIL_BARE_HEAD_BUTTON}
    >
      <Plus {...CIRCLE_ICON} aria-hidden="true" />
    </button>
  );
  const collapseButton = !sidebarInStrip && viewport === "wide" && density !== "icons" ? (
    <button
      type="button"
      data-sidebar-compact-toggle
      aria-expanded="true"
      onClick={() => setSidebarCollapsed(true)}
      aria-label={t("sidebar.collapse")}
      title={t("sidebar.collapse")}
      className={SIDEBAR_HEAD_BUTTON}
    >
      <PanelLeft {...CIRCLE_ICON} aria-hidden="true" />
    </button>
  ) : null;
  const uiCustomize = useUiCustomize();
  const storedLayout = useUiLayout();
  useEffect(() => {
    if (!uiCustomize.active) return;
    uiCustomize.ensureSidebarSections(roster.sectionIds);
  }, [uiCustomize.active, roster.sectionIds, uiCustomize.ensureSidebarSections]);
  const sidebarZone = uiCustomize.active
    ? mergeSidebarSections(uiCustomize.draft.zones.sidebar, roster.sectionIds)
    : mergeSidebarSections(storedLayout.zones.sidebar, roster.sectionIds);
  const sidebarZoneProps = useUiZoneProps("sidebar");
  const wrapHead = (id: string, node: ReactNode) => {
    if (!node) return null;
    if (sidebarComponentHidden(sidebarZone, id)) return null;
    return (
      <UiMovable
        key={id}
        zoneId="sidebar"
        id={id}
        label={t(`ui.customize.item.${id}` as "ui.customize.item.collapse")}
      >
        {node}
      </UiMovable>
    );
  };
  const headById: Record<string, ReactNode> = { collapse: collapseButton, search: searchButton, new: newButton };
  const headButtons = (
    <>
      {sidebarHeadOrder(sidebarZone).map((id) => wrapHead(id, headById[id] ?? null))}
    </>
  );
  // M-20261130-140: rail foot is bare New only (no search, no collapse disc).
  // The places rail lists New itself (lot D3a).
  const railButtons = places ? null : (
    <>
      {sidebarHeadOrder(sidebarZone)
        .filter((id) => id === "new")
        .map((id) => wrapHead(id, id === "new" ? railNewButton : null))}
    </>
  );
  const presentation = projectRosterPresentation(layout.id, projectPresentation.use(), density);
  const showProjects = useProjectsOn() && (density !== "icons" || presentation !== null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const unreadRows = sidebarUnreadRows(roster, sidebarZone.hidden, places);
  const count = unreadRows.bots.length + unreadRows.groups.length;
  const showFilter = count > 0 && !sidebarComponentHidden(sidebarZone, "unreadFilter");
  const filtering = unreadOnly && showFilter && !uiCustomize.active;
  if (unreadOnly && !filtering) setUnreadOnly(false);
  const filterLabel = t("ui.customize.item.unreadFilter");
  const unreadFilter = showFilter ? (
    <button type="button" data-sidebar-unread-filter={count} aria-pressed={filtering}
      title={filtering ? t("sidebar.places.showAll") : filterLabel}
      onClick={() => setUnreadOnly(!filtering)}
      className={cn("my-1 flex min-h-9 w-full items-center justify-center gap-2 rounded-lg text-sm font-medium text-sidebar-ink hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus",
        density !== "icons" && "px-2", filtering && "bg-sidebar-selected")}>
      <ListFilter size={16} aria-hidden="true" />
      <span className={density === "icons" ? "sr-only" : "flex-1 truncate text-start"}>{filterLabel}</span>
      <span className="text-xs tabular-nums">{count}</span>
    </button>
  ) : null;
  const filteredRows = filtering ? <>
    {unreadFilter}
    {unreadRows.bots.map(bot => <VirtualBotListItem key={`bot:${bot.id}`} bot={bot} density={places && density !== "icons" ? "tight" : density}
      quiet={quietRows} query={roster.q} onMenu={actions.setMenu} startRename={actions.renameBotId === bot.id}
      onRenameStarted={() => actions.setRenameBotId(null)} onConversationOpen={open ? onClose : undefined} selection={multi.selectionFor(bot.id)} />)}
    {unreadRows.groups.map(group => <VirtualGroupListItem key={`group:${group.id}`} group={group}
      density={places && density !== "icons" ? "tight" : density} quiet={quietRows} query={roster.q} onMenu={actions.setRoomMenu} />)}
  </> : null;
  const sectionIdsForList = orderedSidebarSections(sidebarZone, [
    "pinnedTiles", ...(showFilter ? ["unreadFilter"] : []), ...(showProjects ? ["projects"] : []), ...(workBot ? ["dots-work", "dots-roster"] : []), ...roster.sectionIds,
  ]);
  // #4588: the Primary Bot as an ordinary row (same avatar, name and status
  // line), first in the list, its star on the avatar. Beside the Dots work it
  // waits with the rest of the roster.
  const primaryRowNode = primaryRow && (
    <div className="mb-1 pt-1" data-primary-row="">
      <VirtualBotListItem
        bot={primaryRow}
        density={density}
        quiet={quietRows}
        query={roster.q}
        onMenu={actions.setMenu}
        startRename={actions.renameBotId === primaryRow.id}
        onRenameStarted={() => actions.setRenameBotId(null)}
        onConversationOpen={open ? onClose : undefined}
        selection={multi.selectionFor(primaryRow.id)}
      />
    </div>
  );

  return (
    <SidebarMascotProvider rootRef={sidebarRef}>
    <aside
      ref={sidebarRef}
      tabIndex={-1}
      aria-label={t("sidebar.aria")}
      data-native-view-overlay
      data-sidebar
      {...sidebarZoneProps}
      // drawer below SIDEBAR_DRAWER_BELOW (~420), the automatic rail up to
      // SIDEBAR_AUTO_RAIL_BELOW, the person's own density above (#5985)
      data-sidebar-layout={viewport === "phone" ? "drawer" : autoRail ? "auto-rail" : "own"}
      data-sidebar-density={density} data-sidebar-logo={showLogo ? "" : undefined}
      data-sidebar-surface=""
      style={density === "icons" ? { width: SIDEBAR_RAIL_WIDTH } : { width: sidebarWidth }}
      className={cn(
        "relative flex h-full shrink-0 flex-col border-r border-sidebar-pane-edge bg-sidebar",
        // The width never transitions: it follows the pointer exactly, and a
        // snap (rail in or out) is drawn with transforms (animateSidebarSnap).
        // Below the drawer boundary only: the sidebar leaves the flow and
        // slides in over the chat. Above it the rail (or own density) stays
        // in the flow. Keep translate scoped to max-drawer: so the desktop
        // sidebar cannot become a containing block for fixed overlays.
        "max-drawer:absolute max-drawer:inset-y-0 max-drawer:left-0 max-drawer:z-40",
        "max-drawer:transition-transform max-drawer:duration-ui",
        open ? "max-drawer:translate-x-0" : "max-drawer:-translate-x-full",
        railList && DOTS_LIST_DRESS,
        places && "[&>.app-resize-handle]:right-0!",
      )}
    >
      {/* The head: the round search button that opens the command palette
          and the round New button (the edge collapses the sidebar, see the
          separator). With a title bar (macOS inset traffic lights, or the
          browser's stand-in dots) and no logo, they sit in the title bar's
          own row, the frame's header height, and the pinned tiles start
          right under (the owner's reference window). With the logo on
          (Settings > Appearance, off by default) or no title bar, the brand
          row holds them under the inset strip. The whole head is the
          window's drag handle on macOS and Windows, every control opted out. */}
      {places ? <PlacesSidebar unreadFilter={unreadFilter} filteredRows={filteredRows} rail={density === "icons"} onNavigate={open ? onClose : undefined} onCollapse={collapseButton ? () => setSidebarCollapsed(true) : null} onCompose={() => onCompose?.()} pinnedBots={roster.pinnedBots} fold={dnd}
        renderBot={(bot) => <VirtualBotListItem bot={bot} density="tight" threads={false} query="" onMenu={actions.setMenu} startRename={actions.renameBotId === bot.id} onRenameStarted={() => actions.setRenameBotId(null)} onConversationOpen={open ? onClose : undefined} selection={multi.selectionFor(bot.id)} />} /> : <>
      <div data-sidebar-head className="window-drag shrink-0">
        {!railList && (macInset || browser) && (density === "icons" || showLogo) && (
          <div className={cn("flex h-9 items-center", density === "icons" ? "justify-center" : "px-4")} aria-hidden={browser ? true : undefined}>
            {browser && (
              <div className="flex items-center gap-2 max-drawer:hidden" data-sidebar-window-dots="">
                <span className="size-3 rounded-full bg-[#ff5f57]" />
                <span className="size-3 rounded-full bg-[#febc2e]" />
                <span className="size-3 rounded-full bg-[#28c840]" />
              </div>
            )}
          </div>
        )}
        {railList ? <DotsListHead onCompose={() => onCompose?.()} /> : density === "icons" ? (
          // M-20261130-140: the rail holds no control at its top; bare New
          // and apps sit in the foot. Search stays on the wide head.
          <div className="h-2" aria-hidden="true" />
        ) : (
          <>
            <div className={titleBarHead ? SIDEBAR_TITLE_ROW : SIDEBAR_HEAD_ROW} data-sidebar-head-row="" data-sidebar-title-row={titleBarHead ? "" : undefined}>
              {titleBarHead && browser && (
                <span className="flex items-center gap-2 max-drawer:hidden" aria-hidden="true" data-sidebar-window-dots="">
                  <span className="size-3 rounded-full bg-[#ff5f57]" />
                  <span className="size-3 rounded-full bg-[#febc2e]" />
                  <span className="size-3 rounded-full bg-[#28c840]" />
                </span>
              )}
              {showLogo && (
                <span className="flex min-w-0 items-center gap-2 text-sidebar-ink" data-sidebar-brand>
                  <PulsatrixMark size={22} />
                  <span className="truncate text-[16px] font-semibold leading-5 tracking-[-0.01em]">{APP_NAME}</span>
                </span>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-2 window-no-drag">
                {headButtons}
              </span>
            </div>
          </>
        )}
      </div>

      <SidebarUnreadPillAbove density={density} count={unread.moreUnread.above} onJump={() => unread.jumpToUnread("above")} />
      {/* Bot list. GET /api/org 404 keeps this roster. */}
      <div ref={listFade.ref} onScroll={() => { listFade.onScroll(); unread.measureUnread(); }} style={listFade.style} className={cn("overscroll-y-none flex-1 overflow-y-auto overflow-x-hidden pb-6 pt-1", density === "icons" ? "px-2" : "pl-3 pr-[13px]", density === "tight" && "pt-0.5")}
        data-virtual-root=""
        data-sidebar-rail={density === "icons" ? "" : undefined}
        onKeyDown={density === "icons" ? moveRailFocus : undefined}
        onContextMenu={sections.orgMode ? (event) => { if (event.target === event.currentTarget || (event.target as HTMLElement).dataset?.sidebarEmpty !== undefined) sections.openOrgMenu(event, null, null); } : undefined}>
        {railLayout && viewport === "phone" && <DotsDrawerPlaces onCompose={() => onCompose?.()} onNavigate={onClose} />}
        {filteredRows ?? <>
        {!workBot && primaryRowNode}
        <ProjectRosterViewer.Provider value={presentation && sectionIdsForList.includes("projects") ? viewerActorId(state.config) : null}>
        <SidebarSectionList
          unreadFilter={unreadFilter}
          work={workBot && <DotsWorkList bot={workBot} organization={sections.orgMode} />}
          rosterLead={workBot && primaryRowNode}
          pinnedTiles={pinnedRows ? (
              <SidebarPinnedTileRows
                pinnedBots={primaryRow ? roster.pinnedBots.filter((bot) => bot.id !== primaryRow.id) : roster.pinnedBots}
                density={density}
                state={state}
                viewerId={roster.viewerId}
                showThreads={showThreads}
                dispatch={dispatch}
                setMenu={actions.setMenu}
                renameBotId={actions.renameBotId}
                onRenameStarted={() => actions.setRenameBotId(null)}
                fold={dnd}
                renderBot={(bot) => <VirtualBotListItem bot={bot} density={density} quiet={quietRows} query={roster.q} onMenu={actions.setMenu} startRename={actions.renameBotId === bot.id} onRenameStarted={() => actions.setRenameBotId(null)} onConversationOpen={open ? onClose : undefined} selection={multi.selectionFor(bot.id)} />}
              />
            ) : density === "tight" ? (
              // the tight list has no tiles: the pinned bots are its first lines (#7338)
              <SidebarPinnedRows bots={primaryRow ? roster.pinnedBots.filter((bot) => bot.id !== primaryRow.id) : roster.pinnedBots} fold={dnd}
                renderBot={(bot) => <VirtualBotListItem bot={bot} density={density} quiet={quietRows} query={roster.q} onMenu={actions.setMenu} startRename={actions.renameBotId === bot.id} onRenameStarted={() => actions.setRenameBotId(null)} onConversationOpen={open ? onClose : undefined} selection={multi.selectionFor(bot.id)} />} />
            ) : <SidebarPinnedGrid
              pinnedBots={primaryRow ? roster.pinnedBots.filter((bot) => bot.id !== primaryRow.id) : roster.pinnedBots}
              density={density}
              state={state}
              viewerId={roster.viewerId}
              showThreads={showThreads}
              dispatch={dispatch}
              setMenu={actions.setMenu}
              renameBotId={actions.renameBotId}
              onRenameStarted={() => actions.setRenameBotId(null)}
            />}
          projects={<SidebarProjects density={density} onNavigate={open ? onClose : undefined} />}
          density={density}
          quietRows={quietRows}
          q={roster.q}
          state={state}
          sectionIds={sectionIdsForList}
          customizeSections={uiCustomize.active}
          teamMap={roster.teamMap}
          botChats={roster.botChats}
          peopleDms={roster.peopleDms}
          sectionedRooms={roster.sectionedRooms}
          unsectionedRooms={roster.unsectionedRooms}
          builtInBots={roster.builtInBots}
          matchingBots={roster.matchingBots}
          visibleGroups={roster.visibleGroups}
          loneGeneral={roster.loneGeneral}
          sectionCollapsed={dnd.sectionCollapsed}
          inTopGrid={roster.inTopGrid}
          renameBotId={actions.renameBotId}
          setRenameBotId={actions.setRenameBotId}
          setMenu={actions.setMenu}
          setRoomMenu={actions.setRoomMenu}
          selectionFor={multi.selectionFor}
          orgMode={sections.orgMode}
          remoteClient={remoteClient}
          sectionEdit={sections.sectionEdit}
          setSectionEdit={sections.setSectionEdit}
          renameOrgSection={sections.renameOrgSection}
          openOrgMenu={sections.openOrgMenu}
          teamMenuReturn={sections.teamMenuReturn}
          setTeamMenu={sections.setTeamMenu}
          drag={dnd}
          renderBot={(props) => <VirtualBotListItem {...props} onConversationOpen={open ? onClose : undefined} />}
          renderGroup={(props) => <VirtualGroupListItem {...props} />}
        />
        </ProjectRosterViewer.Provider>
        {railList && <DotsListFolds />}
        </>}
      </div>
      <SidebarUnreadPillBelow density={density} count={unread.moreUnread.below} onJump={() => unread.jumpToUnread("below")} />
      </>}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {dnd.reorderAnnouncement}
      </p>
      <SidebarMultiSelectBar
        selecting={multi.selecting}
        density={density}
        state={state}
        selectedBotIds={multi.selectedBotIds}
        personal={sections.personal}
        clearSelection={multi.clearSelection}
        setBatchEdit={multi.setBatchEdit}
        setBatchSectionPicker={multi.setBatchSectionPicker}
        setBatchArchiveConfirm={multi.setBatchArchiveConfirm}
        dispatch={dispatch}
      />

      {/* Footer. Extras sit above the account row so they never push it. */}
      <div
        data-sidebar-foot
        data-tour="tools"
        className={cn(density === "icons" ? "px-2 pb-3 pt-1" : "px-4 pb-4")}
      >
        {density === "icons" && !remoteClient && archivedBots.length > 0 && (
          <button
            type="button"
            onClick={() => dispatch({ type: "showArchivedBots" })}
            aria-label={t("sidebar.archived.title")}
            title={t("sidebar.archived.title")}
            className="flex h-9 w-full items-center justify-center rounded-lg px-2 text-sidebar-ink-secondary hover:bg-sidebar-hover hover:text-sidebar-ink"
          >
            <Archive size={20} />          </button>
        )}
        {density === "icons" && !autoRail && !sidebarInStrip && (
          <button
            type="button"
            data-sidebar-compact-toggle
            data-sidebar-rail-bare=""
            aria-expanded="false"
            onClick={() => setSidebarCollapsed(false)}
            aria-label={t("sidebar.expand")}
            title={t("sidebar.expand")}
            className={cn(SIDEBAR_RAIL_BARE_HEAD_BUTTON, "mx-auto my-1")}
          >
            <PanelLeft {...CIRCLE_ICON} aria-hidden="true" />
          </button>
        )}
        {/* #4100: this window listens to a conversation in a chat not on screen */}
        <LiveCallPill
          variant="listening"
          currentBotId={state.selectedId ?? null}
          iconOnly={density === "icons"}
          onOpen={(botId, threadId) => {
            const target = state.bots.find((candidate) => candidate.id === botId);
            if (target) openBotThread(dispatch, target, threadId, showThreads);
          }}
        />
        <SidebarFootExtras density={density} />
        {density === "icons" ? (
          <>
            {/* the wide foot's row, stacked: the avatar and the apps grid */}
            <SidebarRailFoot places={accountPlaces} onOpenApps={() => dispatch({ type: "togglePlugins", open: true })} controls={railButtons} />
          </>
        ) : places ? <PlacesSidebarFoot places={accountPlaces} /> : (
          // The foot (reference design): the account pill, your avatar and
          // name (it opens the account menu, Browse bots included), 6px,
          // then the Connect apps button, then the update button while an
          // update downloads or waits. Both tiles take their height from
          // --foot-tile-h on the row (styles.css).
          railList ? null : <SidebarFoot places={accountPlaces} onOpenApps={() => dispatch({ type: "togglePlugins", open: true })} />
        )}
      </div>

      <BotContextMenu
          menu={actions.menu}
          onClose={() => actions.setMenu(null)}
          onArchive={actions.requestArchive}
          onDelete={(bot) => actions.setConfirm({ kind: "delete", bot })}
          onMoveToSection={(botId) => {
            if (!actions.menu) return;
            actions.setSectionPicker({ botId, x: actions.menu.x, y: actions.menu.y });
          }}
          onRename={(botId) => actions.setRenameBotId(botId)}
          onSelect={(botId) => { multi.setSelecting(true); multi.setSelectedBotIds((current) => current.includes(botId) ? current : [...current, botId]); }}
          // Edit bot opens the bot editor (2026-10-16: it did nothing
          // visible since the panel fallback lost its settings view)
          onEditPersona={(target) => dispatch({ type: "openPersonaEditor", botId: target.id })}
          onMakePrimary={(bot) => void actions.makePrimaryBot(bot.id)}
          onReplacePrimary={(bot) => actions.setPrimaryPicker({ currentId: bot.id, pending: false, error: null })}
        />
      {/* mounted only while asked: the sidebar renders on every bot frame (#3624) */}
      {actions.confirm !== null && <ConfirmDialog
        open
        {...botConfirmCopy(actions.confirm.kind, actions.confirm.bot.name)}
        icon={actions.confirm.kind === "delete" ? <Trash2 size={18} /> : <Archive size={18} />}
        onCancel={actions.cancelConfirm}
        returnFocusRef={sidebarRef}
        onConfirm={() => {
          if (!actions.confirm) return;
          const { kind, bot } = actions.confirm;
          actions.setConfirm(null);
          if (kind === "archive") void actions.archiveBot(bot);
          else dispatch({ type: "deleteBot", botId: bot.id });
        }}
      />}
      {actions.teamFeedback &&
        createPortal(
          <div
            role="status"
            className={cn(
              "fixed bottom-4 left-4 z-[60] flex max-w-[300px] items-center gap-2 rounded-[9px] bg-elevated px-3 py-[9px] text-[12.5px]",
              actions.teamFeedback.error ? "text-danger" : "text-ink",
            )}
          >
            <div className="flex items-center gap-2">
              <span>{actions.teamFeedback.text}</span>
              {actions.teamFeedback.restoreBot && (
                <button
                  onClick={() => void actions.undoBotArchive(actions.teamFeedback!.restoreBot!)}
                  className="rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-hover"
                >
                  {t("common.undo")}
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
      <SidebarOverlays
        state={state}
        dispatch={dispatch}
        sidebarRef={sidebarRef}
        remoteClient={remoteClient}
        actions={actions}
        sections={sections}
        multi={multi}
        dnd={dnd}
        roster={roster}
        roomMenuSlot={<RoomMenuSlot actions={actions} sidebarRef={sidebarRef} />}
      />
      <SidebarResizeHandle
        autoRail={autoRail}
        density={density}
        sidebarWidth={sidebarWidth}
        setSidebarWidth={width.setSidebarWidth}
        sidebarResizing={width.sidebarResizing}
        setSidebarResizing={width.setSidebarResizing}
        sidebarResize={width.sidebarResize}
        setSidebarCollapsed={setSidebarCollapsed}
        resizeSidebar={width.resizeSidebar}
      />
    </aside>
    </SidebarMascotProvider>
  );
}
