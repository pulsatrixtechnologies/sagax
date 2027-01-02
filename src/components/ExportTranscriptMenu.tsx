import { useEffect, useRef, useState, type ReactNode } from "react";
import { TaskPicker } from "./TaskPicker";
import { ThreadFollowUp, type ThreadFollowUpProps } from "./ThreadFollowUp";
import { createPortal } from "react-dom";
import { Bug, Check, ChevronRight, Columns2, Copy, Database, Download, History, LogOut, MessagesSquare, Monitor, MoreHorizontal, Package, Rows2, SquarePen, Upload } from "lucide-react";

import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useHeldMenuMotion } from "./MenuMotion";
import { navigateThreadMenu } from "./BotProjects";
import {
  copyTranscriptToClipboard,
  downloadMarkdownTranscript,
  formatTranscriptMarkdown,
  slugifyTranscriptFilename,
} from "@/lib/export-transcript";
import { transcriptHistory, type TranscriptSource } from "@/lib/transcript-history";
import type { Bot, Message } from "@/state/store";
import { MENU_ROW, MENU_ROW_ACTIVE, MENU_ROW_DANGER, MENU_SURFACE, MenuDivider, MENU_FIT_ROW, SUBMENU_SIDE_OFFSET, useMenuInWindow } from "./menu-look";

/** A row of the menu: the chrome of the sidebar's popover menus. */
const ROW = MENU_ROW;
/** The submenu opens on a short hover and forgives a diagonal path out. */
const SUB_OPEN_MS = 80;
const SUB_CLOSE_MS = 250;

export interface ExportTranscriptMenuProps {
  /** Title of the conversation (bot name or channel name). */
  title: string;
  /** Messages to export. */
  messages: readonly Message[];
  source?: TranscriptSource;
  /** Optional fallback bot name for 1:1 chats. */
  botName?: string;
  /** Whether this is a group room / channel. */
  isGroup?: boolean;
  /** Optional custom CSS classes for the trigger button. */
  className?: string;
  /** Download the bot as its `.sagaxbot.zip` (shown only when given: the
   * viewer may export this bot, src/lib/bot-zip.ts). */
  onExportBot?: () => void;
  /** Open or close the Inspector (Advanced mode; shown only when given). */
  onToggleInspector?: () => void;
  inspectorOpen?: boolean;
  /** The bot's Data window (Experimental; shown only when given). */
  data?: { label: string; onOpen: () => void };
  /** Watch, the chat header's pill as a row (under the rounds top, lot D4a). */
  taskBot?: Bot;
  tasksFirst?: boolean;
  extraActions?: (close: () => void) => ReactNode;
  watch?: { label: string; onOpen: () => void };
  /** #9816: History, this bot's run log already narrowed to it (a row of the
   * tools section, shown only when given). */
  history?: { onOpen: () => void };
  /** A confidential thread: the copy and the download carry its mark. */
  confidential?: boolean;
  followUp?: ThreadFollowUpProps;
  /** A group the viewer may leave (#1480): Leave group, the red last
   * section. The caller asks for confirmation. */
  onLeave?: () => void;
  /** Split right / Split down (#1504): this conversation in a new section
   * of the split view, beside the main chat (src/lib/split-view.ts). */
  onSplit?: (edge: "right" | "bottom") => void;
  /** Clear chat (JC 2026-11-06): a fresh, empty topic with the bot; the
   * earlier ones stay in the history. The first entry of this menu, never a
   * separate header button. `clearChatKey` marks it (the bot's id). */
  onClearChat?: () => void;
  clearChatKey?: string;
  /** Who sees the bot, as a row (the chat header's share pill, where the
   * layout draws the title at the top left, lot D3b): its words and icon,
   * and what opens the share window. */
  share?: { label: string; icon: ReactNode; onOpen: () => void };
}

/**
 * The conversation's one "..." button (2026-10-14): Copy as Markdown,
 * then Export (download the transcript, export the bot as a .zip; a
 * submenu once there are both, 2026-10-16), then the Inspector and the
 * Data window when they are on. It replaces the separate Share, Inspector
 * and Data buttons of the chat header and the bot panel.
 */
export function ExportTranscriptMenu({
  title,
  messages,
  source,
  botName,
  isGroup = false,
  className,
  onExportBot,
  onToggleInspector,
  inspectorOpen = false,
  data,
  taskBot, tasksFirst, extraActions,
  watch,
  followUp,
  confidential = false,
  onLeave,
  onSplit,
  onClearChat,
  clearChatKey,
  history,
  share,
}: ExportTranscriptMenuProps) {
  const [editingDelay, setEditingDelay] = useState(false);
  const [open, setOpen] = useState(false);
  // The popover portals to the body (like BotActionsMenu): the chat column is
  // `isolate`, so a popover placed inside it can never rise above the
  // composer dock beside it, and a pinned approval card drew over the menu's
  // last rows at 900x700 (#8499). Held through the exit so the close plays at
  // the place it opened.
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const motion = useHeldMenuMotion(open ? anchor : null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [sub, setSub] = useState(false);
  // The submenu portals to the body too, placed like the panel: the panel
  // scrolls a tall menu (overflow-y computes overflow-x to auto), so a side
  // submenu drawn inside it was cut (review of #8546).
  const [subAnchor, setSubAnchor] = useState<{ x: number; y: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const subWrapRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  useMenuInWindow(panelRef, motion.value && { left: motion.value.x, top: motion.value.y, right: true });
  useMenuInWindow(subRef, subAnchor && { left: subAnchor.x, top: subAnchor.y, right: true });
  const resetTimer = useRef<number | null>(null);
  const hoverTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
  }, []);
  useEffect(() => { if (!open) setSub(false); }, [open]);

  useEffect(() => {
    if (!open) return;

    // The first row takes focus on open and the trigger takes it back on
    // Escape and on an outside click, as the bot actions menu does.
    panelRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target) && !panelRef.current?.contains(event.target) && !subRef.current?.contains(event.target)) {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const [picker, setPicker] = useState(0);
  const taskRow = taskBot && (
    <button type="button" role="menuitem" data-conversation-tasks="" className={ROW}
      onClick={() => { setOpen(false); setPicker(value => value + 1); }}>
      <MessagesSquare size={16} />{t("task.switch")}
    </button>
  );
  const hasMessages = messages && messages.length > 0;

  const [historyStatus, setHistoryStatus] = useState<"loading" | "failed" | null>(null);
  const exportMarkdown = async (download: boolean) => {
    if (!hasMessages || historyStatus === "loading") return;
    setCopied(false);
    setCopyFailed(false);
    setSub(false);
    let rows = messages;
    if (source?.hasMore) {
      setHistoryStatus("loading");
      try {
        rows = await transcriptHistory(source);
      } catch {
        setHistoryStatus("failed");
        return;
      }
    }
    setHistoryStatus(null);
    const markdown = formatTranscriptMarkdown({
      title, messages: rows, botName, isGroup,
      ...(confidential ? { confidentialMark: t("confidential.mark") } : {}),
    });
    if (download) {
      downloadMarkdownTranscript(slugifyTranscriptFilename(title), markdown);
      setOpen(false);
      return;
    }
    const success = await copyTranscriptToClipboard(markdown);
    setCopyFailed(!success);
    if (success) {
      setCopied(true);
      if (resetTimer.current !== null) window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setCopied(false), 2_000);
    }
  };

  // The reference design's sections, Cursor's rule (2026-10-16): Copy, then the
  // exports (a submenu once there are two), then the tools. Nothing here
  // deletes, so the only red last section is Leave group (#1480).
  const exports: Array<{ key: string; label: string; icon: ReactNode; onSelect: () => void; attr?: Record<string, string> }> = [];
  if (hasMessages) exports.push({ key: "download", label: t("chat.export.download"), icon: <Download size={16} />, onSelect: () => void exportMarkdown(true) });
  if (onExportBot) exports.push({ key: "bot-zip", label: t("chat.export.botZip"), icon: <Package size={16} />, onSelect: () => { setOpen(false); onExportBot(); }, attr: { "data-export-bot-zip": "" } });
  const tools = Boolean(onToggleInspector || data || watch || followUp || history);

  // The portaled submenu's anchor: its right edge 4px into the row (the
  // reference's overlap, SUBMENU_SIDE_OFFSET), its top on the row.
  const anchorSub = () => {
    const rect = subWrapRef.current?.getBoundingClientRect();
    if (rect) setSubAnchor({ x: rect.left - SUBMENU_SIDE_OFFSET, y: rect.top });
  };
  const openSub = (focus: boolean) => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    anchorSub();
    setSub(true);
    if (focus) requestAnimationFrame(() => subRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus());
  };
  const hoverSub = (next: boolean) => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => { if (next) anchorSub(); setSub(next); }, next ? SUB_OPEN_MS : SUB_CLOSE_MS);
  };
  const exportRow = (entry: (typeof exports)[number], inSub = false) => (
    <button key={entry.key} type="button" role="menuitem" {...entry.attr} onClick={entry.onSelect} className={ROW}
      onPointerOver={inSub ? undefined : () => hoverSub(false)}>
      {entry.icon}
      <span className="flex-1 truncate">{entry.label}</span>
    </button>
  );

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        ref={triggerRef}
        onClick={() => {
          if (open) { setOpen(false); return; }
          // The menu's right edge lines up with the control's right edge (the
          // wrapper, where the popover used to sit with right-0), 4px below it.
          const rect = menuRef.current!.getBoundingClientRect();
          setAnchor({ x: rect.right, y: rect.bottom + 4 });
          setEditingDelay(false);
          setOpen(true);
        }}
        aria-label={t("chat.moreMenu.aria")}
        aria-haspopup="menu"
        aria-expanded={open}
        data-conversation-menu=""
        {...(onClearChat ? { "data-clear-chat-menu": clearChatKey ?? "" } : {})}
        className={cn(CIRCLE_BUTTON, open && "bg-circle-hover", className)}
        title={t("chat.moreMenu.aria")}
      >
        <MoreHorizontal size={18} strokeWidth={1.75} />
      </button>

      {taskBot && picker > 0 && <TaskPicker key={picker} bot={taskBot} initialOpen anchor={triggerRef} />}
      {motion.shown && motion.value && createPortal(
        <div
          ref={panelRef}
          role="menu"
          aria-label={t("chat.moreMenu.aria")}
          onKeyDown={(event) => {
            if (event.target instanceof Element && subRef.current?.contains(event.target)) return;
            navigateThreadMenu(event);
          }}
          style={{ left: motion.value.x, top: motion.value.y }}
          onScroll={() => setSub(false)}
          className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-40 max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain", motion.className)} {...motion.exitProps}
        >
          {tasksFirst && taskRow}
          {share && (
            <>
              <button type="button" role="menuitem" data-conversation-share="" onClick={() => { setOpen(false); share.onOpen(); }} onPointerOver={() => hoverSub(false)} className={ROW}>
                {share.icon}
                <span className="flex-1 truncate">{share.label}</span>
              </button>
              <MenuDivider />
            </>
          )}
          {onClearChat && (
            <>
              <button
                type="button"
                role="menuitem"
                data-chat-clear=""
                data-new-topic={clearChatKey ?? ""}
                onClick={() => { setOpen(false); onClearChat(); }}
                onPointerOver={() => hoverSub(false)}
                className={ROW}
              >
                <SquarePen size={16} />
                <span className="flex-1 truncate">{t("chat.clearChat")}</span>
              </button>
              <MenuDivider />
            </>
          )}
          {!hasMessages ? (
            <div className="px-2 py-1.5 text-[12px] text-ink-secondary">
              {t("chat.export.empty")}
            </div>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void exportMarkdown(false)}
                onPointerOver={() => hoverSub(false)}
                className={ROW}
              >
                {copied ? (
                  <Check size={16} className="shrink-0 text-success" />
                ) : (
                  <Copy size={16} />
                )}
                <span className="flex-1 truncate">
                  {copied ? t("chat.export.copied") : t("chat.export.copy")}
                </span>
              </button>

              {(copyFailed || historyStatus) && (
                <div role="status" className="px-2 py-1.5 text-[12px] text-ink-secondary">
                  {historyStatus === "loading" ? t("botPanel.loading") : historyStatus === "failed" ? t("sideThread.loadFailed") : t("chat.export.copyFailed")}
                </div>
              )}
            </>
          )}

          {exports.length === 1 && exportRow(exports[0]!)}
          {exports.length > 1 && (
            <div ref={subWrapRef} className="relative" onPointerOver={() => { if (!sub) hoverSub(true); }}>
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={sub}
                data-export-submenu=""
                onClick={() => (sub ? setSub(false) : openSub(true))}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
                  event.preventDefault();
                  openSub(true);
                }}
                className={sub ? MENU_ROW_ACTIVE : ROW}
              >
                <Upload size={16} />
                <span className="flex-1 truncate">{t("chat.export.submenu")}</span>
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-ink-tertiary" />
              </button>
            </div>
          )}

          {onSplit && (
            <>
              <MenuDivider />
              <button
                type="button"
                role="menuitem"
                data-conversation-split="right"
                onClick={() => { setOpen(false); onSplit("right"); }}
                onPointerOver={() => hoverSub(false)}
                className={ROW}
              >
                <Columns2 size={16} />
                <span className="flex-1 truncate">{t("splitView.splitRight")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                data-conversation-split="bottom"
                onClick={() => { setOpen(false); onSplit("bottom"); }}
                onPointerOver={() => hoverSub(false)}
                className={ROW}
              >
                <Rows2 size={16} />
                <span className="flex-1 truncate">{t("splitView.splitDown")}</span>
              </button>
            </>
          )}
          {!tasksFirst && taskRow}
          {history && <ConversationHistoryRow onOpen={() => { setOpen(false); history.onOpen(); }} onHover={() => hoverSub(false)} />}
          {extraActions?.(() => setOpen(false))}
          {tools && <MenuDivider />}
          {followUp && <ThreadFollowUp minutes={followUp.minutes} editing={editingDelay}
            edit={() => { setSub(false); setEditingDelay(true); }}
            save={(minutes) => { followUp.save(minutes); setOpen(false); }} />}
          {watch && (
            <button type="button" role="menuitem" data-conversation-watch="" onClick={() => { setOpen(false); watch.onOpen(); }} onPointerOver={() => hoverSub(false)} className={ROW}>
              <Monitor size={16} />
              <span className="flex-1 truncate">{watch.label}</span>
            </button>
          )}
          {onToggleInspector && (
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={inspectorOpen}
              data-conversation-inspector=""
              title={t("chat.inspectorHint")}
              onClick={() => { setOpen(false); onToggleInspector(); }}
              onPointerOver={() => hoverSub(false)}
              className={ROW}
            >
              <Bug size={16} />
              <span className="flex-1 truncate">{t("chat.inspector")}</span>
              {inspectorOpen && <Check size={14} className="shrink-0 text-accent" />}
            </button>
          )}
          {data && (
            <button
              type="button"
              role="menuitem"
              data-data-window-button=""
              title={data.label}
              onClick={() => { setOpen(false); data.onOpen(); }}
              onPointerOver={() => hoverSub(false)}
              className={ROW}
            >
              <Database size={16} />
              <span className="flex-1 truncate">{t("dataWindow.open")}</span>
            </button>
          )}
          {onLeave && (
            <>
              <MenuDivider />
              <button
                type="button"
                role="menuitem"
                data-conversation-leave-group=""
                onClick={() => { setOpen(false); onLeave(); }}
                onPointerOver={() => hoverSub(false)}
                className={MENU_ROW_DANGER}
              >
                <LogOut size={16} />
                <span className="flex-1 truncate">{t("groupPanel.leave")}</span>
              </button>
            </>
          )}
        </div>,
        document.body,
      )}

      {/* one level, opened toward the window (the button sits at its right
          edge), portaled to the body so the panel's scroll never cuts it */}
      {sub && subAnchor && createPortal(
        <div
          ref={subRef}
          role="menu"
          aria-label={t("chat.export.submenu")}
          data-export-choices=""
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setSub(false);
              panelRef.current?.querySelector<HTMLElement>("[data-export-submenu]")?.focus();
              return;
            }
            navigateThreadMenu(event);
          }}
          style={{ left: subAnchor.x, top: subAnchor.y }}
          className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50")}
        >
          {exports.map((entry) => exportRow(entry, true))}
        </div>,
        document.body,
      )}
    </div>
  );
}

/** #9816: History, a row of the tools section (#9816). */
export function ConversationHistoryRow({ onOpen, onHover }: { onOpen: () => void; onHover: () => void }) {
  return (
    <button type="button" role="menuitem" data-conversation-history="" onClick={onOpen} onPointerOver={onHover} className={ROW}>
      <History size={16} />
      <span className="flex-1 truncate">{t("routines.logs")}</span>
    </button>
  );
}
