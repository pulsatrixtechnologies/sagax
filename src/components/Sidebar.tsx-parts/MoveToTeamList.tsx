// The "Move to" submenu of a bot row, a room row and a member row: the
// submenu trigger, the teams to pick, and "New team..." asked for in place.
// Sidebar.tsx keeps it under its own name (it re-exports MoveToTeamList).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronRight, Folder, FolderInput, FolderMinus, FolderPlus } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useStoreSelector } from "@/state/store-selector";
import { equalRows, peerBots, peerGroups } from "@/state/view-slices";
import { itemKey, personalSectionNames, personalSectionOf, type SectionItemKind } from "@/lib/personal-sections";
import { usePersonalLayout } from "./helpers";
import { MENU_FIT_ROW, MENU_ROW, MENU_SURFACE, MenuDivider } from "../menu-look";

/** The "Move to" submenu's content: the existing teams (checkmark on the
 * current one), No team, then New team… which asks for the name in place.
 * Exported for tests. */
export function MoveToTeamList({
  sections,
  current,
  onAssign,
  initialCreating = false,
}: {
  sections: readonly string[];
  /** the target's current team; "" = none */
  current: string;
  /** "" takes it out of its team */
  onAssign: (section: string) => void;
  initialCreating?: boolean;
}) {
  const [creating, setCreating] = useState(initialCreating);
  const [draft, setDraft] = useState("");
  const create = () => {
    const name = draft.trim();
    if (!name || name.length > 60) return;
    onAssign(name);
  };
  const row = MENU_ROW;
  return (
    <>
      {sections.map((section) => (
        <button
          key={section}
          type="button"
          role="menuitemradio"
          aria-checked={section === current}
          data-move-target={section}
          onClick={() => onAssign(section)}
          className={row}
        >
          <Folder size={16} />
          <span className="min-w-0 flex-1 truncate">{section}</span>
          {section === current && <Check size={14} />}
        </button>
      ))}
      <button
        type="button"
        role="menuitemradio"
        aria-checked={!current}
        data-move-target=""
        onClick={() => onAssign("")}
        className={row}
      >
        <FolderMinus size={16} />
        <span className="min-w-0 flex-1">{t("sidebar.bot.noTeam")}</span>
        {!current && <Check size={14} />}
      </button>
      <MenuDivider />
      {creating ? (
        <form
          data-move-new-form=""
          className="flex items-center gap-2 px-0.5 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <input
            autoFocus
            maxLength={60}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setCreating(false); setDraft(""); }
            }}
            placeholder={t("sidebar.section.newContextAria")}
            aria-label={t("sidebar.section.newContextAria")}
            className="min-w-0 flex-1 rounded-lg border border-border bg-ink/[0.03] px-2.5 py-1.5 text-[13px] leading-[18px] text-ink placeholder:text-ink-secondary focus:border-border-strong focus:outline-none"
          />
        </form>
      ) : (
        <button
          type="button"
          role="menuitem"
          data-move-new=""
          onClick={() => setCreating(true)}
          className={row}
        >
          <FolderPlus size={16} />
          {t("sidebar.section.newContext")}
        </button>
      )}
    </>
  );
}

export function MoveToSectionItem({
  itemKind,
  itemId,
  fallbackSection,
  dismissAttr,
  onAssign,
  label = t("sidebar.bot.moveToSection"),
}: {
  itemKind: SectionItemKind;
  itemId: string;
  /** The server's section, used only when sections are not personal. */
  fallbackSection?: string | undefined;
  /** Keeps a click in the submenu from dismissing the menu that opened it. */
  dismissAttr: "data-bot-menu" | "data-room-menu";
  onAssign: (section: string) => void;
  label?: string;
}) {
  const state = useStoreSelector((current) => ({
    bots: peerBots(current),
    groups: peerGroups(current),
    sections: current.sections,
  }), (a, b) => equalRows(a.bots, b.bots) && equalRows(a.groups, b.groups) && Object.is(a.sections, b.sections));
  const personal = usePersonalLayout();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<number | null>(null);
  const sections = personal ? personalSectionNames(personal) : [...new Set([
    ...(state.sections ?? []),
    ...state.bots.flatMap((item) => item.section ? [item.section] : []),
    ...state.groups.flatMap((group) => group.section ? [group.section] : []),
  ])];
  const current = (personal ? personalSectionOf(personal, itemKey(itemKind, itemId)) : fallbackSection)?.trim() ?? "";
  const show = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hide = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpen(false), 160);
  };
  useEffect(() => () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
  }, []);
  const place = () => {
    const trigger = triggerRef.current?.getBoundingClientRect();
    if (!trigger) return { top: 8, left: 8 };
    const width = 240;
    const left = trigger.right + width + 8 > window.innerWidth
      ? Math.max(8, trigger.left - width - 4)
      : trigger.right + 4;
    return { top: Math.max(8, trigger.top), left };
  };
  const submenuStyle = open ? place() : undefined;
  return (
    <div onMouseEnter={show} onMouseLeave={hide}>
      <button
        ref={triggerRef}
        type="button"
        role="menuitem"
        data-menu-item="move"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          show();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") { event.preventDefault(); show(); }
        }}
        className={MENU_ROW}
      >
        <FolderInput size={16} />
        <span className="min-w-0 flex-1">{label}</span>
        <ChevronRight size={14} className="text-ink-tertiary" />
      </button>
      {open && submenuStyle && createPortal(
        <div
          role="menu"
          {...{ [dismissAttr]: "" }}
          aria-label={label}
          onMouseEnter={show}
          onMouseLeave={hide}
          style={{ top: submenuStyle.top, left: submenuStyle.left }}
          className={cn(MENU_SURFACE, MENU_FIT_ROW, "fixed z-50 max-h-[calc(100dvh-16px)] overflow-y-auto overscroll-contain")}
        >
          <MoveToTeamList sections={sections} current={current} onAssign={onAssign} />
        </div>,
        document.body,
      )}
    </div>
  );
}
