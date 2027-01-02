import type { SidebarState } from "./types";
import { ProjectRosterViewer, waitsShownInProjects } from "../projects/project-attention";
import { useContext, useCallback, useState, type ReactNode } from "react";
import type { Bot, Group } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import {
  BOT_CHATS_SECTION_ID,
  BUILT_IN_SECTION_ID,
  PEOPLE_SECTION_ID,
  isMyTeamSectionName,
  userSectionId,
  userSectionName,
} from "@/lib/sidebar-layout";
import { sidebarSectionAttention } from "@/lib/sidebar-attention";
import { orderedBots, useSectionBotOrder } from "@/lib/section-bot-order";
import { SidebarSectionHeader } from "../SidebarSectionHeader";
import { SectionNameInput } from "../OrgSectionMenu";
import { sidebarBotActivityTasks } from "../SidebarBotActivity";
import { MIN_QUERY } from "../SearchResults";
import type { SidebarDensity } from "@/lib/sidebar-preferences";
import { GENERAL_BOT_ORDER_KEY, GENERAL_SECTION_ID, SECTION_DRAG_TYPE, isAutomaticSidebarSection, sectionLabel } from "./helpers";
import type { MenuState, SectionListDrag, SelectionFor, TeamMapEntry } from "./types";
import { UiMovableBlock, uiMovableTag } from "@/components/ui-customize";
import { useSidebarRoomDrag } from "../SidebarRoomDrag";
import { ROW_MOTION_ATTR, SidebarRowMotion } from "./SidebarRowMotion";

type BotRowProps = {
  bot: Bot;
  density: SidebarDensity;
  quiet: boolean;
  query: string;
  onMenu: (menu: MenuState) => void;
  startRename: boolean;
  onRenameStarted: () => void;
  selection: ReturnType<SelectionFor>;
};

type GroupRowProps = {
  group: Group;
  density: SidebarDensity;
  quiet: boolean;
  query: string;
  onMenu: (menu: { groupId: string; x: number; y: number }) => void;
};

export function SidebarSectionList({
  density,
  quietRows,
  q,
  state,
  sectionIds,
  pinnedTiles,
  unreadFilter,
  projects,
  work,
  rosterLead,
  teamMap,
  botChats,
  peopleDms,
  sectionedRooms,
  unsectionedRooms,
  builtInBots,
  matchingBots,
  visibleGroups,
  loneGeneral,
  sectionCollapsed,
  inTopGrid,
  renameBotId,
  setRenameBotId,
  setMenu,
  setRoomMenu,
  selectionFor,
  orgMode,
  remoteClient,
  sectionEdit,
  setSectionEdit,
  renameOrgSection,
  openOrgMenu,
  teamMenuReturn,
  setTeamMenu,
  drag,
  renderBot,
  renderGroup,
  customizeSections = false,
}: {
  density: SidebarDensity;
  quietRows: boolean;
  q: string;
  state: SidebarState;
  sectionIds: string[];
  pinnedTiles: ReactNode;
  unreadFilter?: ReactNode;
  projects: ReactNode;
  work?: ReactNode;
  /** The row drawn above the sections, when the roster waits folded under `work`. */
  rosterLead?: ReactNode;
  teamMap: TeamMapEntry[];
  botChats: Group[];
  peopleDms: Group[];
  sectionedRooms: Group[];
  unsectionedRooms: Group[];
  builtInBots: Bot[];
  matchingBots: Bot[];
  visibleGroups: Group[];
  loneGeneral: boolean;
  sectionCollapsed: (id: string) => boolean;
  inTopGrid: (bot: Bot) => boolean;
  renameBotId: string | null;
  setRenameBotId: (id: string | null) => void;
  setMenu: (menu: MenuState) => void;
  setRoomMenu: (menu: { groupId: string; x: number; y: number }) => void;
  selectionFor: SelectionFor;
  orgMode: boolean;
  remoteClient: boolean;
  sectionEdit: { mode: "rename"; name: string } | null;
  setSectionEdit: (value: { mode: "rename"; name: string } | null) => void;
  renameOrgSection: (oldName: string, name: string) => Promise<string | null>;
  openOrgMenu: (event: React.MouseEvent<HTMLElement>, name: string | null, id: string | null) => void;
  teamMenuReturn: React.MutableRefObject<HTMLElement | null>;
  setTeamMenu: (value: { name: string; x: number; y: number }) => void;
  drag: SectionListDrag;
  renderBot: (props: BotRowProps) => ReactNode;
  renderGroup: (props: GroupRowProps) => ReactNode;
  /** Whole-app customize mode: wrap each section block as a movable component. */
  customizeSections?: boolean;
}) {
  const projectViewer = useContext(ProjectRosterViewer);
  const renameStarted = useCallback(() => setRenameBotId(null), [setRenameBotId]);
  const {
    draggingSectionId,
    dropTarget,
    itemDropId,
    botDropLine,
    setItemDropId,
    setDraggingSectionId,
    sectionDragRef,
    acceptItemDrag,
    updateSectionDropTarget,
    updateBotDropLine,
    dropItem,
    dropSection,
    resetSectionDrag,
    itemDragProps,
    toggleSection,
    moveSidebarSection,
    layoutInteractive,
  } = drag;
  const botOrder = useSectionBotOrder();
  const dispatch = useStoreDispatch();
  const [roomAnnounce, setRoomAnnounce] = useState("");
  const roomDrag = useSidebarRoomDrag({
    dispatch,
    announce: setRoomAnnounce,
    enabled: layoutInteractive && !q,
    groups: state.groups ?? visibleGroups,
  });

  // the tight list (#7338): 2px between rows, 6px between teams, 24px headings
  const isBlock = (id: string) => id === "unreadFilter" || id === "projects" || id === "pinnedTiles" || id === "dots-work" || id === "dots-roster";
  const teams = sectionIds.filter((id) => !isBlock(id));
  const tight = density === "tight";
  const stack = tight ? "flex flex-col gap-0.5" : "flex flex-col gap-1";
  // Keep the leading blocks outside the team's flex gap, including in the rail.
  // A block moved between teams stays at its saved position in the stack.
  // With the selected bot's work drawn, the roster waits in one folded group
  // and the sections move inside it: blocks then step among blocks only.
  const folded = sectionIds.includes("dots-roster") || Boolean(work);
  const blocks = folded ? sectionIds.filter(isBlock) : sectionIds;
  const firstTeam = folded || customizeSections ? 0 : teams.length ? sectionIds.indexOf(teams[0]) : sectionIds.length;
  const [rosterOpen, setRosterOpen] = useState(false);
  const block = (id: string): ReactNode => (
    <UiMovableBlock key={id} zoneId="sidebar" id={id} list={blocks} nestedControls={id === "dots-roster" || id === "dots-work"}
      label={id === "unreadFilter" ? t("ui.customize.item.unreadFilter") : id === "dots-work" ? t("ui.customize.item.dotsWork") : id === "dots-roster" ? t("sidebar.dots.roster") : id === "projects" ? t("projects.title") : t("ui.customize.item.pinnedTiles")}>
      {id === "unreadFilter" ? unreadFilter : id === "dots-work" ? <div data-sidebar-section-id={id}>{work}</div> : id === "dots-roster" ? rosterFold() : id === "projects" ? projects : pinnedTiles}
    </UiMovableBlock>
  );
  const rosterFold = () => {
    const bots = [...teamMap.flatMap((team) => [...team.chiefs, ...team.members]).filter((bot) => !inTopGrid(bot)), ...builtInBots];
    const rooms = [...botChats, ...peopleDms, ...sectionedRooms, ...unsectionedRooms];
    const open = customizeSections || rosterOpen;
    return (
      <div data-dots-roster="" className="mt-3 flex flex-col">
        <SidebarSectionHeader tight name={t("sidebar.dots.roster")} collapsed={!open} count={bots.length + rooms.length}
          attention={open ? undefined : sidebarSectionAttention(bots, rooms)}
          onToggle={() => setRosterOpen((value) => !value)} reorderable={false} dragging={false} />
        {open && <>{rosterLead}{sections()}</>}
      </div>
    );
  };
  const sections = () => {
    // Filled as the rows below are built, read once the list is drawn.
    const order: string[] = [];
    const row = (id: string) => {
      order.push(id);
      return { [ROW_MOTION_ATTR]: id };
    };
    const folds = [...teams, BUILT_IN_SECTION_ID].filter(sectionCollapsed);
    return (
    <SidebarRowMotion className={stack} order={order} scene={JSON.stringify([density, q, customizeSections, folds])}>
      <div className="sr-only" aria-live="polite">{roomAnnounce}</div>
      {matchingBots.length === 0 && visibleGroups.length === 0 && q && q.length < MIN_QUERY && (
        <div className="px-3 py-6 text-center text-[13px] text-sidebar-ink-secondary">{t("sidebar.noMatch", { query: q })}</div>
      )}
      {(folded ? teams : sectionIds.slice(firstTeam)).map((id) => {
        if (isBlock(id)) return block(id);
        const team = teamMap.find((item) => (item.key ? userSectionId(item.name) : GENERAL_SECTION_ID) === id);
        const sectionName = team?.name || userSectionName(id);
        const sectionDisplayName = team?.key && !isMyTeamSectionName(team.name) ? team.name : sectionLabel(id);
        const savedOrder = team?.key ? botOrder[team.name] : id === GENERAL_SECTION_ID ? botOrder[GENERAL_BOT_ORDER_KEY] : undefined;
        const sectionChiefItems = orderedBots((team?.chiefs ?? []).filter((bot) => !inTopGrid(bot)), savedOrder);
        const sectionGroupItems = roomDrag.list(
          id === BOT_CHATS_SECTION_ID
            ? botChats
            : id === PEOPLE_SECTION_ID
              ? peopleDms
              : team
                ? (team.key ? sectionedRooms.filter((group) => group.section === team.name) : unsectionedRooms)
                : [],
        );
        const sectionBotItems = orderedBots((team?.members ?? []).filter((bot) => !inTopGrid(bot)), savedOrder);
        const visibleBotIds = [...sectionChiefItems, ...sectionBotItems].map((bot) => bot.id);
        // A sub-team (#2045) sits under its parent, one step in, and folds
        // away with it.
        let ancestor = team?.parent;
        for (let hops = 0; ancestor && hops < 8; hops += 1) {
          if (sectionCollapsed(userSectionId(ancestor))) return null;
          ancestor = teamMap.find((item) => item.name === ancestor)?.parent;
        }
        const depth = density !== "icons" ? team?.depth ?? 0 : 0;
        const collapsed = sectionCollapsed(id);
        const queued = collapsed ? [...sectionChiefItems, ...sectionBotItems].flatMap((bot) =>
          sidebarBotActivityTasks(bot, state.pendingQueued).filter((task) => task.queued).map((task) => `${bot.name}: ${task.title}`)) : [];
        const attention = collapsed
          ? sidebarSectionAttention(
              [...sectionChiefItems, ...sectionBotItems].map(bot =>
                bot.activity === "waiting-on-you" && waitsShownInProjects(bot, projectViewer)
                  ? { unread: bot.unread } : bot),
              sectionGroupItems,
            )
          : undefined;
        const sectionBlock = (
          <div
            key={customizeSections ? undefined : id}
            data-sidebar-section-id={id}
            // Outside the mode the section wears its own two ids, on the node it
            // already has, so a right click on its gaps holds this section and
            // not the whole sidebar (M-20261129-029). In the mode, UiMovable does.
            {...(customizeSections ? {} : uiMovableTag("sidebar", id))}
            data-sub-team-of={team?.parent}
            style={depth ? { paddingLeft: depth * 12 } : undefined}
            onDragOver={(event) => {
              if (customizeSections) return;
              if (!acceptItemDrag(event, id, visibleBotIds)) updateSectionDropTarget(event, id);
              else updateBotDropLine(event, id, visibleBotIds);
            }}
            onDragLeave={(event) => {
              if (customizeSections) return;
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                if (itemDropId === id) setItemDropId(null);
                if (botDropLine?.sectionId === id) updateBotDropLine(event, "", []);
              }
            }}
            onDrop={(event) => {
              if (customizeSections) return;
              if (!dropItem(event, id, team?.key ?? "", visibleBotIds)) dropSection(event);
            }}
            data-item-drop={itemDropId === id ? "" : undefined}
            className={cn(
              stack,
              density !== "icons" && id !== teams[0] && (tight ? "pt-1.5" : "pt-2.5"),
              itemDropId === id && "rounded-lg bg-sidebar-hover/70 ring-1 ring-accent/50",
            )}
          >
            {dropTarget?.id === id && dropTarget.place === "before" && draggingSectionId !== id && (
              <div className="mx-2 h-0.5 rounded-full bg-accent" />
            )}
            {density !== "icons" && sectionEdit?.mode === "rename" && team?.key && sectionEdit.name === team.key ? (
              <SectionNameInput initial={team.key} onSave={(name) => renameOrgSection(team.key!, name)} onCancel={() => setSectionEdit(null)} />
            ) : density !== "icons" && !(id === GENERAL_SECTION_ID && loneGeneral) && (
              <SidebarSectionHeader
                tight={tight}
                name={sectionDisplayName}
                count={sectionChiefItems.length + sectionBotItems.length + sectionGroupItems.length}
                onContextMenu={orgMode && layoutInteractive && !isAutomaticSidebarSection(id) ? (event) => openOrgMenu(event, team?.key || null, id) : !remoteClient && layoutInteractive && sectionName ? (event) => {
                  event.preventDefault();
                  teamMenuReturn.current = event.currentTarget.querySelector<HTMLElement>("button") ?? event.currentTarget;
                  setTeamMenu({ name: sectionName, x: event.clientX, y: event.clientY });
                } : undefined}
                collapsed={collapsed}
                attention={attention}
                onToggle={layoutInteractive ? () => toggleSection(id) : undefined}
                reorderable={layoutInteractive && teams.length > 1}
                dragging={draggingSectionId === id}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(SECTION_DRAG_TYPE, id);
                  event.dataTransfer.setData("text/plain", id);
                  sectionDragRef.current = { from: id, over: null };
                  setDraggingSectionId(id);
                }}
                onDragEnd={resetSectionDrag}
                onMove={(direction) => moveSidebarSection(id, direction)}
              />
            )}
            {collapsed && queued.length > 0 && <button type="button" onClick={() => toggleSection(id)}
              title={`${t("task.queued")} · ${queued.join(", ")}`} aria-label={`${t("sidebar.section.expand", { name: sectionLabel(id) })} · ${t("task.queued")} · ${queued.join(", ")}`}
              className="mx-3 mb-1 self-start rounded bg-sidebar-hover px-2 py-0.5 text-[10px] text-sidebar-ink-secondary hover:text-sidebar-ink">{t("task.queued")} · {queued.length}</button>}
            {!collapsed && (
              <div
                data-sidebar-nest
                role="group"
                aria-label={sectionDisplayName}
                className={stack}
              >
                {sectionChiefItems.map((bot) => (
                  <div key={bot.id} data-sidebar-rail-divider {...row(bot.id)} {...itemDragProps("bot", bot.id)}>
                    {botDropLine?.sectionId === id && botDropLine.beforeId === bot.id && (
                      <div data-sidebar-bot-drop-line="" className="mx-2 h-0.5 rounded-full bg-accent" />
                    )}
                    {renderBot({
                      bot,
                      density,
                      quiet: quietRows,
                      query: q,
                      onMenu: setMenu,
                      startRename: renameBotId === bot.id,
                      onRenameStarted: renameStarted,
                      selection: selectionFor(bot.id),
                    })}
                  </div>
                ))}
                {sectionGroupItems.map((group) => roomDrag.wrap(
                  group.id,
                  // Every row carries the rail divider mark, a person
                  // included (#7939): the rail's thin separator (styles.css)
                  // hangs off this attribute, not off the drag mark, so a
                  // person gets the line without becoming draggable and
                  // fileable into sections. Dragging stays as it was: a room
                  // files into a section like a room's (its section is
                  // dropped when the conversation is filed), a person and a
                  // bot-to-bot chat do not.
                  <div key={group.id} data-sidebar-rail-divider {...row(group.id)} {...(group.dm || group.peopleDm ? {} : itemDragProps("group", group.id))}>
                    {renderGroup({
                      group,
                      density,
                      quiet: quietRows,
                      query: q,
                      onMenu: setRoomMenu,
                    })}
                  </div>,
                ))}
                {sectionBotItems.map((bot) => (
                  <div key={bot.id} data-sidebar-rail-divider {...row(bot.id)} {...itemDragProps("bot", bot.id)}>
                    {botDropLine?.sectionId === id && botDropLine.beforeId === bot.id && (
                      <div data-sidebar-bot-drop-line="" className="mx-2 h-0.5 rounded-full bg-accent" />
                    )}
                    {renderBot({
                      bot,
                      density,
                      quiet: quietRows,
                      query: q,
                      onMenu: setMenu,
                      startRename: renameBotId === bot.id,
                      onRenameStarted: renameStarted,
                      selection: selectionFor(bot.id),
                    })}
                  </div>
                ))}
                {botDropLine?.sectionId === id && botDropLine.beforeId === null && visibleBotIds.length > 0 && (
                  <div data-sidebar-bot-drop-line="" className="mx-2 h-0.5 rounded-full bg-accent" />
                )}
              </div>
            )}
            {dropTarget?.id === id && dropTarget.place === "after" && draggingSectionId !== id && (
              <div className="mx-2 h-0.5 rounded-full bg-accent" />
            )}
          </div>
        );
        if (!customizeSections) return sectionBlock;
        return (
          <UiMovableBlock
            key={id}
            zoneId="sidebar"
            id={id}
            label={sectionDisplayName}
            list={folded ? teams : sectionIds}
          >
            {sectionBlock}
          </UiMovableBlock>
        );
      })}

      {builtInBots.length > 0 && (() => {
        const collapsed = sectionCollapsed(BUILT_IN_SECTION_ID);
        return (
          <div data-sidebar-section-id={BUILT_IN_SECTION_ID} className={cn(stack, density !== "icons" && teams.length > 0 && (tight ? "pt-1.5" : "pt-2.5"))}>
            {density !== "icons" && (
              <SidebarSectionHeader
                tight={tight}
                name={sectionLabel(BUILT_IN_SECTION_ID)}
                count={builtInBots.length}
                collapsed={collapsed}
                reorderable={false}
                dragging={false}
                onToggle={layoutInteractive ? () => toggleSection(BUILT_IN_SECTION_ID) : undefined}
              />
            )}
            {!collapsed && (
              <div data-sidebar-nest role="group" aria-label={sectionLabel(BUILT_IN_SECTION_ID)} className={stack}>
                {builtInBots.map((bot) => (
                  <div key={bot.id} data-sidebar-rail-divider {...row(bot.id)} {...itemDragProps("bot", bot.id)}>
                    {renderBot({
                      bot,
                      density,
                      quiet: quietRows,
                      query: q,
                      onMenu: setMenu,
                      startRename: renameBotId === bot.id,
                      onRenameStarted: renameStarted,
                      selection: selectionFor(bot.id),
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

    </SidebarRowMotion>
    );
  };
  if (folded) return <>{blocks.map(block)}</>;
  return <>
    {sectionIds.slice(0, firstTeam).map(block)}
    {sections()}
  </>;
}
