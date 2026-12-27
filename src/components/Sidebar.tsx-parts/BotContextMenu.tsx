import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AppWindow, Archive, ArrowLeftRight, Bell, BellDot, EyeOff, FolderInput, ListChecks, Loader2, Pencil, Pin, PinOff, PictureInPicture2, Plus, Share2, Star, Trash2, UserRoundPen } from "lucide-react";
import { equalRows, peerBots } from "@/state/view-slices";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { api, openBot, startNewTopic, type Bot } from "@/state/store";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useHeldMenuMotion } from "../MenuMotion";
import { MENU_FIT_ROW, MENU_ROW_DANGER, MENU_SURFACE, MenuDivider, menuRow, useMenuInWindow } from "../menu-look";
import { navigateThreadMenu } from "../BotProjects";
import { showBotArchive, showBotDelete, showBotRename, showServerSectionMove } from "@/lib/bot-capabilities";
import { isViewersPrimaryBot, viewerOwnsBot } from "@/lib/primary-bot";
import { isBotFloating, subscribeFloatingBots, toggleFloatingBot } from "@/lib/floating-bots";
import { hideFromSidebar } from "@/lib/sidebar-hidden";
import { botShowsUnread } from "@/lib/bot-unread";
import { canOpenBotInOwnWindow, openBotInOwnWindow } from "@/lib/chat-windows";
import { useShowThreads } from "@/lib/thread-preferences";
import { assignPersonalSection, usePersonalLayout } from "./helpers";
import { orgViewerId } from "./useSidebarSections";
import { MoveToSectionItem } from "./MoveToTeamList";
import { botListedThreads, useBulkThreadActions, type BulkThreadOwner } from "./bulkThreadActions";
import type { MenuState } from "./types";

/** Mark As Read from the row menu: every thread of the bot the person has
 * not read, by the same read route opening a bot uses; the server's frame
 * clears the dot. */
function markBotRead(bot: Bot) {
  const threads = (bot.tasks ?? []).filter((task) => task.unread && task.archivedAt === undefined).map((task) => task.threadId);
  for (const threadId of threads.length ? threads : [bot.threadId]) {
    api(`/api/bots/${bot.id}/read`, { method: "POST", body: JSON.stringify({ threadId }) }).catch(() => {});
  }
}

/** The same point the bot row's context menu and "more" button already use. */
export function openBotContextMenu(onMenu: (menu: MenuState) => void, botId: string, event: React.MouseEvent) {
  event.preventDefault();
  onMenu({ botId, x: event.clientX, y: event.clientY });
}

export function BotContextMenu({
  menu,
  onClose,
  onArchive,
  onDelete,
  onMoveToSection,
  onRename,
  onMakePrimary,
  onReplacePrimary,
  variant = "sidebar",
  onEditPersona,
  onSelect,
}: {
  /** Starts a multi-selection with this bot (the sidebar row menu only). */
  onSelect?: (botId: string) => void;
  menu: MenuState | null;
  onClose: () => void;
  onArchive?: (bot: Bot) => void;
  onDelete?: (bot: Bot) => void;
  onMoveToSection?: (botId: string) => void;
  onRename: (botId: string) => void;
  /** "mascot": the bot panel's mascot menu (Edit persona, Rename, Put on the
   * desktop, Make primary bot). "sidebar": the row menu. */
  variant?: "sidebar" | "mascot";
  /** Mascot menu: open the persona editor on this bot. */
  onEditPersona?: (bot: Bot) => void;
  /** Make this bot the viewer's Primary Bot (one per person). */
  onMakePrimary?: (bot: Bot) => void;
  /** Open "Choose a primary Bot" to hand the role to another of their bots. */
  onReplacePrimary?: (bot: Bot) => void;
}) {
  const motion = useHeldMenuMotion(menu);
  const shown = motion.value;
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const state = useStoreSelector((current) => ({
    bots: peerBots(current),
    config: current.config,
    deletingBots: current.deletingBots,
    selectedId: current.selectedId,
    settingsOpen: current.settingsOpen,
  }), (a, b) => equalRows(a.bots, b.bots) && Object.is(a.config, b.config) && Object.is(a.deletingBots, b.deletingBots) && Object.is(a.selectedId, b.selectedId) && Object.is(a.settingsOpen, b.settingsOpen));
  const showThreads = useShowThreads();
  const bulk = useBulkThreadActions();
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const personal = usePersonalLayout();
  const bot = shown ? state.bots.find((b) => b.id === shown.botId) : undefined;
  const floating = useSyncExternalStore(subscribeFloatingBots, () => (shown ? isBotFloating(shown.botId) : false), () => false);
  const menuRef = useRef<HTMLDivElement>(null);
  // Menu length changes with thread settings, permissions, and locale:
  // measured after every render; the viewport cap handles short windows.
  useMenuInWindow(menuRef, shown && { left: shown.x, top: shown.y });
  // Focus moves in once per open and back out on close. It stays apart from
  // the listeners below: Sidebar passes a fresh onClose every render, and
  // re-running this with them would pull focus back to the first item.
  useEffect(() => {
    if (!menu) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menuRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    return () => { if (opener?.isConnected) opener.focus(); };
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-bot-menu]")) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [menu, onClose]);

  if (!motion.shown || !bot || !shown) return null;
  const canRename = showBotRename(state.config, bot);
  const canArchive = showBotArchive(state.config, bot);
  const canDelete = showBotDelete(state.config, bot);
  const canMoveSection = showServerSectionMove(state.config, personal !== null, [bot]);
  const deleting = state.deletingBots[bot.id] === true;
  const visibleBotCount = state.bots.filter((candidate) => !candidate.hidden).length;
  const archiveBlocked = Boolean(bot.chiefOfStaff) || visibleBotCount <= 1;
  const archiveHint = bot.chiefOfStaff
    ? t("sidebar.bot.archiveBlockedChief")
    : visibleBotCount <= 1
      ? t("sidebar.bot.archiveBlockedLast")
      : undefined;
  // The rows above leave out when each topic was last written in (peerBots):
  // what opens or starts a topic reads the bot itself, or every topic would
  // pass for an empty one and New topic would do nothing (#10223).
  const wholeBot = () => getState().bots.find((candidate) => candidate.id === bot.id) ?? bot;
  // Another bot opens behind its settings as its row would (openBot); the
  // bot on screen stays on the thread it shows.
  const openForSettings = () => {
    if (state.selectedId === bot.id) dispatch({ type: "select", id: bot.id });
    else openBot(dispatch, wholeBot(), showThreads);
  };
  const item = (
    icon: React.ReactNode,
    label: string,
    onClick?: () => void,
    opts?: { danger?: boolean; disabled?: boolean; hint?: string; id?: string; showHint?: boolean; keepOpen?: boolean },
  ) => (
    <button
      key={label}
      type="button"
      role="menuitem"
      data-menu-item={opts?.id}
      disabled={opts?.disabled}
      onClick={() => {
        onClick?.();
        if (!opts?.keepOpen) onClose();
      }}
      title={opts?.hint}
      className={cn(
        menuRow(opts?.danger ? "danger" : "idle"),
        opts?.showHint && opts.hint && "h-auto py-1.5",
      )}
    >
      {icon}
      {opts?.showHint && opts.hint ? (
        <span className="flex min-w-0 flex-col">
          <span>{label}</span>
          <span data-menu-item-reason="" className="text-[11.5px] leading-4 text-ink-secondary">{opts.hint}</span>
        </span>
      ) : label}
    </button>
  );
  const divider = (key: string) => <MenuDivider key={key} />;
  // Put the bot on the desktop (or back): a floating character to chat with.
  const floatItem = item(
    <PictureInPicture2 size={16} />,
    floating ? t("floatingBots.menu.unfloat") : t("floatingBots.menu.float"),
    () => toggleFloatingBot(bot.id),
    { id: floating ? "remove-from-desktop" : "put-on-desktop" },
  );
  // The Primary Bot (one per person): its own menu offers to hand the role
  // to another of the viewer's bots; the viewer's other bots offer to take
  // it. Someone else's bot shared with the viewer offers neither.
  const viewerId = orgViewerId(state);
  const primaryItem = isViewersPrimaryBot(bot, viewerId)
    ? onReplacePrimary && item(<ArrowLeftRight size={16} />, t("sidebar.bot.replacePrimary"), () => onReplacePrimary(bot))
    : viewerOwnsBot(bot, viewerId) && !bot.hidden
      ? onMakePrimary && item(<Star size={16} />, t("sidebar.bot.makePrimary"), () => onMakePrimary(bot))
      : null;

  // Share opens the bot editor on its Sharing page, the flow the bot panel
  // already has (people, teams and their level). Offered wherever the server
  // has an organization to share in; every member shares their own bots, the
  // server keeps its own rules about other people's.
  const shareItem = state.config?.viewer?.principalId
    ? item(<Share2 size={16} />, t("sidebar.bot.share"), () => dispatch({ type: "toggleSettings", open: true, botId: bot.id, section: "sharing" }), { id: "share" })
    : null;

  const menuFrame = (children: React.ReactNode) => createPortal(
    <div
      ref={menuRef}
      data-bot-menu
      data-sidebar
      data-bot-menu-variant={variant}
      role="menu"
      aria-label={t("sidebar.bot.actions", { name: bot.name })}
      onKeyDown={navigateThreadMenu}
      style={{ top: shown.y, left: shown.x }}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-[60] max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain", motion.className)} {...motion.exitProps}
    >
      {children}
    </div>,
    document.body,
  );
  if (variant === "mascot") {
    // Rename stays where the name shows (the panel), and Make primary bot in
    // the sidebar menu's More: this menu keeps the two avatar actions.
    return menuFrame([
      item(<UserRoundPen size={16} />, t("botPanel.editBot"), () => onEditPersona?.(bot), { id: "edit-persona" }),
      item(
        <PictureInPicture2 size={16} />,
        floating ? t("floatingBots.menu.unfloat") : t("floatingBots.menu.float"),
        () => toggleFloatingBot(bot.id),
        { id: floating ? "remove-from-desktop" : "put-on-desktop" },
      ),
    ]);
  }

  const archiveItem = canArchive ? item(
    <Archive size={16} />,
    t("sidebar.bot.archive"),
    () => onArchive?.(bot),
    { id: "archive", disabled: archiveBlocked, hint: archiveHint },
  ) : null;
  // One label for the bot editor everywhere: "Edit bot". Without the
  // editor (the companion connection) it opens the bot's panel.
  const editItem = item(<UserRoundPen size={16} />, t("botPanel.editBot"), () => {
    if (onEditPersona && !remoteClient) { onEditPersona(bot); return; }
    openForSettings();
    if (!state.settingsOpen) dispatch({ type: "toggleSettings", open: true });
  }, { id: "edit" });
  // "Move to ›" sits at the first level, right under Pin, in Simple and
  // Advanced alike (2026-10-15): right-click is the way to file a bot.
  const moveItem = canMoveSection ? <MoveToSectionItem
    key="move"
    itemKind="bot"
    itemId={bot.id}
    fallbackSection={bot.section}
    dismissAttr="data-bot-menu"
    label={t("sidebar.bot.moveTo")}
    onAssign={(section) => {
      if (personal) {
        const failed = assignPersonalSection("bot", bot.id, section);
        if (failed) dispatch({ type: "error", message: failed });
      } else {
        dispatch({ type: "updateBot", botId: bot.id, patch: { section: section || undefined } });
      }
      onClose();
    }}
  /> : null;

  // New thread comes first (2026-10-15): #518 had left the sidebar with
  // no way to start a conversation with a bot. newTask selects the bot too.
  // Threads turned off (the single stream): New topic, a fresh context in
  // the same conversation (docs/single-stream-orchestration.md).
  // Threads on: Archive all threads and Delete all threads of this bot.
  const threadsOwner: BulkThreadOwner | null = showThreads ? { kind: "bot", id: bot.id, tasks: botListedThreads(bot) } : null;
  const newThreadItem = showThreads ? item(<Plus size={16} />, t("task.newShort"), () => {
    dispatch({ type: "newTask", botId: bot.id });
  }, { id: "new-thread" }) : item(<Plus size={16} />, t("stream.newTopic"), () => {
    // a draft over the conversation, created with its first message
    startNewTopic(dispatch, wholeBot());
  }, { id: "new-topic" });

  // One flat menu, no More. The reference's groups, in its order (owner,
  // 2026-11-17, #4639): [Pin, Mark as Unread, New window] | [Hide from
  // sidebar, Delete]. What the sidebar menu already had stays in its own
  // groups around them: New thread first, Move to › under Pin, Rename, Edit
  // bot, Share, Make primary bot, Put on the desktop after the first group,
  // the bulk thread actions and Archive beside Hide and Delete. Mark all as
  // read and Model… stay out (2026-10-15). Copy link and Copy conversation ID
  // left this menu (owner, 2026-11-25, #5373): the link stays in the bot
  // page's Share bubble and in the bot's "..." menu.
  const unread = botShowsUnread(bot);
  const markItem = item(
    unread ? <Bell size={16} /> : <BellDot size={16} />,
    unread ? t("sidebar.bot.markRead") : t("sidebar.bot.markUnread"),
    () => {
      if (unread) markBotRead(bot);
      else dispatch({ type: "markUnread", botId: bot.id });
    },
    { id: unread ? "mark-read" : "mark-unread" },
  );
  // A second window of the bot's own chat: where this surface can open one
  // (the desktop app, a browser); hidden where it cannot.
  const windowItem = canOpenBotInOwnWindow()
    ? item(<AppWindow size={16} />, t("sidebar.bot.newWindow"), () => { void openBotInOwnWindow(bot); }, { id: "new-window" })
    : null;
  const entries = remoteClient ? [
    ...(newThreadItem ? [newThreadItem] : []),
    floatItem,
    ...(canMoveSection ? [item(<FolderInput size={16} />, t("sidebar.bot.moveTo"), () => {
      onClose();
      onMoveToSection?.(bot.id);
    }, { id: "move" })] : []),
    editItem,
    ...(shareItem ? [shareItem] : []),
    markItem,
  ] : [
    ...(newThreadItem ? [newThreadItem, divider("d-new")] : []),
    item(
      bot.pinned ? <PinOff size={16} /> : <Pin size={16} />,
      bot.pinned ? t("sidebar.bot.unpin") : t("sidebar.bot.pin"),
      () => dispatch({ type: "updateBot", botId: bot.id, patch: { pinned: !bot.pinned } }),
      { id: "pin" },
    ),
    ...(moveItem ? [moveItem] : []),
    markItem,
    ...(windowItem ? [windowItem] : []),
    ...(onSelect && variant === "sidebar" ? [item(<ListChecks size={16} />, t("sidebar.select.start"), () => onSelect(bot.id), { id: "select" })] : []),
    divider("d-name"),
    ...(canRename ? [item(<Pencil size={16} />, t("persona.menu.rename"), () => onRename(bot.id), { id: "rename" })] : []),
    editItem,
    ...(shareItem ? [shareItem] : []),
    ...(primaryItem ? [primaryItem] : []),
    floatItem,
    ...(threadsOwner ? [
      divider("d-threads"),
      item(<Archive size={16} />, t("task.archiveAll"), () => { void bulk.archiveAll(threadsOwner); },
        { id: "archive-all-threads", disabled: bulk.count(threadsOwner, "archive") === 0 }),
      item(<Trash2 size={16} />, t("task.deleteAll"), () => { void bulk.deleteAll(threadsOwner); },
        { id: "delete-all-threads", danger: true, disabled: bulk.count(threadsOwner, "delete") === 0 }),
    ] : []),
    divider("d-place"),
    // Only this person's sidebar: the bot, its owner and everyone else
    // keep it; Archive is the bot-wide action.
    item(<EyeOff size={16} />, t("sidebar.hidden.hide"), () => hideFromSidebar("bot", bot.id), { id: "hide" }),
    ...(archiveItem ? [archiveItem] : []),
    ...(canDelete ? [<BotDeleteMenuItem
      key="delete"
      deleting={deleting}
      onClick={() => {
        onClose();
        onDelete?.(bot);
      }}
    />] : []),
  ];

  return createPortal(
    <div
      ref={menuRef}
      data-bot-menu
      data-sidebar
      role="menu"
      aria-label={t("sidebar.bot.actions", { name: bot.name })}
      onKeyDown={navigateThreadMenu}
      style={{ top: shown.y, left: shown.x }}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-40 max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain", motion.className)} {...motion.exitProps}
    >
      {entries}
    </div>,
    document.body,
  );
}

export function archivedDeleteAllCopy() {
  return {
    title: t("sidebar.archived.deleteAllTitle"),
    body: t("sidebar.archived.deleteAllBody"),
    confirmLabel: t("sidebar.archived.deleteAll"),
    tone: "danger" as const,
  };
}

export function BotDeleteMenuItem({ deleting, onClick }: { deleting: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      data-menu-item="delete"
      disabled={deleting}
      aria-busy={deleting || undefined}
      onClick={onClick}
      title={deleting ? t("sidebar.bot.deleteCheckingTitle") : undefined}
      className={cn(
        MENU_ROW_DANGER,
        deleting && "cursor-default",
      )}
    >
      {deleting ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}
      {deleting ? t("sidebar.bot.deleteChecking") : t("common.delete")}
    </button>
  );
}
