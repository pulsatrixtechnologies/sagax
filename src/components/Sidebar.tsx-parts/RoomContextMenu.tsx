import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Archive, BellDot, Check, ClipboardCopy, EyeOff, FolderPlus, LogOut, Pencil, PinOff, Trash2, UserRound, X } from "lucide-react";
import { equalRows, peerGroups } from "@/state/view-slices";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useHeldMenuMotion } from "../MenuMotion";
import { MENU_FIT_ROW, MENU_ROW, MENU_ROW_DANGER, MENU_SURFACE, useMenuInWindow } from "../menu-look";
import { useThreadsMode } from "@/lib/thread-preferences";
import { peopleDmPeer } from "@/lib/people-dm";
import { viewerActorId } from "@/lib/viewer";
import { viewerMayDeleteGroup, viewerOwnsGroup } from "@/lib/group-owner";
import { canLeaveGroup } from "@/lib/group-leave";
import { nextRename } from "@/lib/rename";
import { copyText } from "@/lib/copy-text";
import { hideFromSidebar } from "@/lib/sidebar-hidden";
import { assignPersonalSection } from "./helpers";
import { MoveToSectionItem } from "./MoveToTeamList";
import { groupListedThreads, useBulkThreadActions, type BulkThreadOwner } from "./bulkThreadActions";

export type MemberMenuItem = "viewProfile" | "copyConversationId" | "hide" | "unpin" | "moveTo" | "markUnread";

/** Right-click on a person row (a people-DM). Unpin only while that row is
 * pinned. No rename, no delete, no force-stop. */
export function memberMenuItems(row: { peer: boolean; pinned: boolean }): MemberMenuItem[] {
  const items: MemberMenuItem[] = [];
  if (row.peer) items.push("viewProfile");
  items.push("copyConversationId", "hide");
  if (row.pinned) items.push("unpin");
  items.push("moveTo", "markUnread");
  return items;
}

/** Copy for the room delete confirmation. Deleting a room drops its messages
 * and every thread in it and turns off the routines that run there; the bots
 * in it are untouched. Bot⇄bot rooms are labelled threads in the menu. */

export function RoomContextMenu({
  menu,
  onClose,
  onMoveToSection,
  onDelete,
  onLeave,
}: {
  menu: { groupId: string; x: number; y: number } | null;
  onClose: () => void;
  onMoveToSection: (groupId: string) => void;
  onDelete: (groupId: string) => void;
  /** #1480: leave a group you were added to (the caller confirms). */
  onLeave?: (groupId: string) => void;
}) {
  const motion = useHeldMenuMotion(menu);
  const shown = motion.value;
  const dispatch = useStoreDispatch();
  const state = useStoreSelector((current) => ({
    config: current.config,
    groups: peerGroups(current),
  }), (a, b) => Object.is(a.config, b.config) && equalRows(a.groups, b.groups));
  const remoteClient = window.ogb?.remoteClient?.active === true;
  const group = shown ? state.groups.find((g) => g.id === shown.groupId) : undefined;
  const threadsOn = useThreadsMode() !== "one";
  const bulk = useBulkThreadActions();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(group?.name ?? "");
  const roomMenuRef = useRef<HTMLDivElement>(null);
  useMenuInWindow(roomMenuRef, shown && { left: shown.x, top: shown.y });

  useEffect(() => {
    if (!menu) return;
    setDraft(state.groups.find((g) => g.id === menu.groupId)?.name ?? "");
    setRenaming(false);
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-room-menu]")) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onClose);
    };
  }, [menu, onClose]);

  if (!motion.shown || !group || !shown) return null;
  const isBotChat = Boolean(group.dm);
  const peerId = group.peopleDm ? peopleDmPeer(group, viewerActorId(state.config), new Map())?.id : undefined;
  const member = group.peopleDm ? memberMenuItems({ peer: Boolean(peerId), pinned: group.pinned === true }) : [];
  const memberHas = (item: MemberMenuItem) => member.includes(item);
  // Threads on: Archive all threads and Delete all threads of this room
  // (a conversation with a person keeps its own menu).
  const threadsOwner: BulkThreadOwner | null = threadsOn && !group.peopleDm && !remoteClient ? { kind: "group", id: group.id, tasks: groupListedThreads(group) } : null;
  const ownsRoom = viewerOwnsGroup(group, state.config);
  const mayDelete = viewerMayDeleteGroup(group, state.config);
  const saveRename = () => {
    const name = nextRename(group.name, draft);
    if (name) dispatch({ type: "patchGroup", groupId: group.id, patch: { name } });
    onClose();
  };
  return createPortal(
    <div
      ref={roomMenuRef}
      data-room-menu
      data-sidebar
      data-member-menu={group.peopleDm ? "" : undefined}
      style={{ top: shown.y, left: shown.x }}
      className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-40 overflow-hidden", motion.className)} {...motion.exitProps}
    >
      {peerId && (
        <button
          onClick={() => {
            onClose();
            dispatch({ type: "openPersonPanel", personId: peerId });
          }}
          className={MENU_ROW}
        >
          <UserRound size={16} />
          {t("personPanel.view")}
        </button>
      )}
      {!group.peopleDm && !remoteClient && ownsRoom && (renaming ? (
        <div className="flex items-center gap-1 px-0.5 py-0.5">
          <input
            autoFocus
            value={draft}
            maxLength={100}
            aria-label={t("sidebar.room.renameAria", { name: group.name })}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                saveRename();
              }
              if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
            className="min-w-0 flex-1 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-secondary focus:border-border-strong focus:outline-none"
          />
          <button
            type="button"
            onClick={saveRename}
            aria-label={isBotChat ? t("sidebar.room.saveChatName") : t("sidebar.room.saveChannelName")}
            title={t("common.save")}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink"
          >
            <Check size={15} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label={isBotChat ? t("sidebar.room.cancelChatRename") : t("sidebar.room.cancelChannelRename")}
            title={t("common.cancel")}
            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary hover:bg-raised hover:text-ink"
          >
            <X size={15} />
          </button>
        </div>
      ) : (
        <button
          onClick={() => {
            setDraft(group.name);
            setRenaming(true);
          }}
          className={MENU_ROW}
        >
          <Pencil size={16} />
          {isBotChat ? t("sidebar.room.renameChat") : t("sidebar.room.renameChannel")}
        </button>
      ))}
      {!remoteClient && !isBotChat && !group.peopleDm && (
        <button
          onClick={() => {
            onClose();
            onMoveToSection(group.id);
          }}
          className={MENU_ROW}
        >
          <FolderPlus size={16} />
          {t("sidebar.section.moveToContext")}
        </button>
      )}
      {threadsOwner && <>
        <button type="button" role="menuitem" data-menu-item="archive-all-threads" disabled={bulk.count(threadsOwner, "archive") === 0}
          onClick={() => { onClose(); void bulk.archiveAll(threadsOwner); }}
          className={MENU_ROW}>
          <Archive size={16} />
          {t("task.archiveAll")}
        </button>
        <button type="button" role="menuitem" data-menu-item="delete-all-threads" disabled={bulk.count(threadsOwner, "delete") === 0}
          onClick={() => { onClose(); void bulk.deleteAll(threadsOwner); }}
          className={MENU_ROW_DANGER}>
          <Trash2 size={16} />
          {t("task.deleteAll")}
        </button>
      </>}
      <button
        onClick={() => {
          void copyText(group.threadId);
          onClose();
        }}
        className={MENU_ROW}
      >
        <ClipboardCopy size={16} />
        {t("sidebar.copyConversationId")}
      </button>
      <button
        onClick={() => {
          if (peerId) hideFromSidebar("person", peerId);
          else hideFromSidebar("group", group.id);
          onClose();
        }}
        className={MENU_ROW}
      >
        <EyeOff size={16} />
        {peerId ? t("sidebar.hidden.close") : t("sidebar.hidden.hide")}
      </button>
      {memberHas("unpin") && (
        <button
          type="button"
          onClick={() => {
            dispatch({ type: "patchGroup", groupId: group.id, patch: { pinned: false } });
            onClose();
          }}
          className={MENU_ROW}
        >
          <PinOff size={16} />
          {t("sidebar.bot.unpin")}
        </button>
      )}
      {memberHas("moveTo") && (
        <MoveToSectionItem
          itemKind="group"
          itemId={group.id}
          fallbackSection={group.section}
          dismissAttr="data-room-menu"
          label={t("sidebar.bot.moveTo")}
          onAssign={(section) => {
            // Personal folders on an organization server. A people-DM refuses
            // a section patch, so this never writes the server's section.
            const failed = assignPersonalSection("group", group.id, section);
            if (failed) dispatch({ type: "error", message: failed });
            onClose();
          }}
        />
      )}
      {memberHas("markUnread") && (
        <button
          type="button"
          onClick={() => {
            dispatch({ type: "patchGroup", groupId: group.id, patch: { unread: true } });
            onClose();
          }}
          className={MENU_ROW}
        >
          <BellDot size={16} />
          {t("sidebar.bot.markUnread")}
        </button>
      )}
      {onLeave && canLeaveGroup(group, state.config, remoteClient) && (
        <button
          type="button"
          data-room-leave=""
          onClick={() => {
            onClose();
            onLeave(group.id);
          }}
          className={MENU_ROW_DANGER}
        >
          <LogOut size={16} />
          {t("groupPanel.leave")}
        </button>
      )}
      {!group.peopleDm && !remoteClient && mayDelete && <button
        onClick={() => {
          onClose();
          onDelete(group.id);
        }}
        className={MENU_ROW_DANGER}
      >
        <Trash2 size={16} />
        {isBotChat ? t("sidebar.room.deleteChat") : t("sidebar.room.deleteChannel")}
      </button>}
    </div>,
    document.body,
  );
}
