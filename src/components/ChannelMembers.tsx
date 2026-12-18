// Presentational roster. The booleans only hide controls. Ajouter calls the matching callback.

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MENU_ROW, MENU_SURFACE, useMenuInWindow } from "./menu-look";
import { t } from "@/lib/i18n";
import { Ellipsis, Plus, X } from "lucide-react";

import type { MausColor } from "@/lib/mascot";
import { BotAvatar, InitialsAvatar, type BotAvatarProps } from "./Avatar";
import { PersonLabelTag } from "./LabelTag";
import { WithPresence } from "./PresenceDot";
import { personLabel } from "@/lib/human-label";

export function channelRosterActions(input: {
  actorRole: "owner" | "admin" | "member" | null;
  actorId: string;
  bots: { id: string; ownerUserId?: string }[];
  /** Organization server: false when someone else owns the group. Such a
   * member still brings their own bots (server/groups/group-ownership.ts). */
  ownsRoom?: boolean;
  /** Bots already in the room: one of yours there is not offered again. */
  memberIds?: readonly string[];
}): { canAddHuman: boolean; canAddBot: boolean } {
  const actor = input.actorId.trim().toLowerCase();
  // A member owning the room adds coworkers too; the server limits them to
  // people the organization directory shows them (#1061).
  const canAddHuman = input.ownsRoom !== false && input.actorRole !== null;
  const inRoom = new Set(input.memberIds ?? []);
  const canAddBot = actor !== "" && input.bots.some((bot) => (bot.ownerUserId ?? "").trim().toLowerCase() === actor && !inRoom.has(bot.id));
  return { canAddHuman, canAddBot };
}

function initialsFor(label: string): string {
  const parts = label.trim().split(/[\s@._-]+/).filter(Boolean);
  const letters = (parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "");
  return (letters || label.slice(0, 2)).toUpperCase();
}

export function ChannelMembers(props: {
  humans: { id: string; label?: string; detail?: string; avatarUrl?: string; removable?: boolean }[];
  /** Each bot with its look (BotAvatar's fields), so a bot reads the same here as in the chat. */
  bots: Array<{ id: string; name: string; title?: string; color?: string; removable?: boolean } & Omit<BotAvatarProps["bot"], "name" | "color">>;
  canAddHuman: boolean;
  canAddBot: boolean;
  onAddHuman?: () => void;
  onAddBot?: () => void;
  onRemoveHuman?: (id: string) => void;
  /** Open a person's panel from their row (organization server). */
  onOpenHuman?: (id: string) => void;
  onRemoveBot?: (id: string) => void;
  /** The add row's label: "Ajouter mon robot" for a member who does not own the room. */
  addBotLabel?: string;
  /** 2026-11-03 (JC): the group's lead (who answers a plain message), shown
   * on its row; with onSetLead, every other row offers "Make lead". */
  leadBotId?: string;
  /** A room whose lead is no longer in it: a small banner names the loss and
   * the way to give the room a new lead (absent: no banner). */
  leadMissing?: boolean;
  onSetLead?: (id: string) => void;
  part?: "all" | "humans" | "bots";
}) {
  const part = props.part ?? "all";
  return (
    <div className="flex flex-col gap-3">
      {props.leadMissing && (
        <p role="note" data-lead-missing="" className="rounded-xl bg-card px-3 py-2 text-[12.5px] leading-4 text-ink-secondary">
          {t("groupPanel.lead.missing")}
          {props.onSetLead && ` ${t("groupPanel.lead.missingHint")}`}
        </p>
      )}
      {part !== "bots" && (
      <section>
        {part === "all" && <h2 className="px-2 text-[12px] font-semibold text-ink-secondary">Gens</h2>}
        <ul className="overflow-hidden rounded-xl bg-card">
          {props.humans.map((human) => {
            const label = personLabel(human.label, human.id);
            return (
              <li key={human.id} className="flex items-center gap-3 border-b border-hairline/30 px-3 py-2 last:border-b-0">
                {(() => {
                  const face = (
                    <>
                      <WithPresence principalId={human.id} avatarSize={32}>
                        {human.avatarUrl ? (
                          <img src={human.avatarUrl} alt="" width={32} height={32} className="size-8 shrink-0 rounded-full object-cover" />
                        ) : (
                          <InitialsAvatar initials={initialsFor(label)} size={32} />
                        )}
                      </WithPresence>
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-ink"><span className="min-w-0 truncate">{label}</span><PersonLabelTag principalId={human.id} tone="surface" className="max-w-[46%] shrink" /></div>
                        {human.detail && <div className="truncate text-[12px] text-ink-secondary">{human.detail}</div>}
                      </div>
                    </>
                  );
                  return props.onOpenHuman ? (
                    <button type="button" data-open-person={human.id} onClick={() => props.onOpenHuman?.(human.id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left hover:[&_div:first-child]:underline">
                      {face}
                    </button>
                  ) : face;
                })()}
                {human.removable && (
                  <button
                    type="button"
                    aria-label={t("channelMembers.remove", { name: label })}
                    onClick={() => props.onRemoveHuman?.(human.id)}
                    className="rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink"
                  >
                    <X size={14} />
                  </button>
                )}
              </li>
            );
          })}
          {props.canAddHuman && (
            <li>
              <button type="button" aria-label={t("common.add")} onClick={() => props.onAddHuman?.()} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[14px] text-ink hover:bg-control/40">
                <span className="flex size-8 items-center justify-center rounded-full border border-dashed border-hairline text-ink-secondary"><Plus size={14} /></span>
                {t("common.add")}
              </button>
            </li>
          )}
        </ul>
      </section>
      )}
      {part !== "humans" && (
      <section>
        {part === "all" && <h2 className="px-2 text-[12px] font-semibold text-ink-secondary">Bots</h2>}
        <ul className="overflow-hidden rounded-xl bg-card">
          {props.bots.map((bot) => (
            <RosterBotRow key={bot.id} bot={bot} lead={props.leadBotId === bot.id}
              onSetLead={props.leadBotId === bot.id ? undefined : props.onSetLead}
              onRemoveBot={props.onRemoveBot} />
          ))}
          {props.canAddBot && (
            <li>
              <button type="button" aria-label={props.addBotLabel ?? t("common.add")} onClick={() => props.onAddBot?.()} className="flex w-full items-center gap-3 px-3 py-2 text-left text-[14px] text-ink hover:bg-control/40">
                <span className="flex size-8 items-center justify-center rounded-full border border-dashed border-hairline text-ink-secondary"><Plus size={14} /></span>
                {props.addBotLabel ?? t("common.add")}
              </button>
            </li>
          )}
        </ul>
      </section>
      )}
    </div>
  );
}

// M-20261208-085: open the lead action from the row's context menu.
function RosterBotRow({ bot, lead, onSetLead, onRemoveBot }: {
  bot: Parameters<typeof ChannelMembers>[0]["bots"][number];
  lead: boolean;
  onSetLead?: (id: string) => void;
  onRemoveBot?: (id: string) => void;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useMenuInWindow(menuRef, at);
  useEffect(() => {
    if (!at) return;
    const outside = (event: Event) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setAt(null);
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", outside, true);
    };
  }, [at]);
  return (
    <li ref={rowRef} data-roster-bot="" tabIndex={onSetLead ? 0 : undefined}
      aria-haspopup={onSetLead ? "menu" : undefined} aria-expanded={onSetLead ? Boolean(at) : undefined}
      onContextMenu={onSetLead ? (event) => {
        event.preventDefault();
        setAt({ left: event.clientX, top: event.clientY });
      } : undefined}
      onKeyDown={onSetLead ? (event) => {
        if (event.target !== event.currentTarget || !(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10") || event.key === "Enter" || event.key === " ")) return;
        event.preventDefault();
        const bounds = event.currentTarget.getBoundingClientRect();
        setAt({ left: bounds.left, top: bounds.bottom });
      } : undefined} className="group/bot flex items-center gap-3 border-b border-hairline/30 px-3 py-2 last:border-b-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus">
      <BotAvatar
        bot={{ ...bot, color: (bot.color ?? "green") as MausColor }}
        size={32}
        state="idle"
        animated={false}
      />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-medium text-ink">{bot.name}</div>
        {bot.title && <div className="truncate text-[12px] text-ink-secondary">{bot.title}</div>}
      </div>
      {lead && (
        <span data-lead-badge="" title={t("groupPanel.lead.badgeTitle", { name: bot.name })} className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[11.5px] font-medium leading-4 text-accent-text">
          {t("groupPanel.lead.badge")}
        </span>
      )}
      {onSetLead && (
        <button type="button" aria-label={t("groupPanel.lead.makeAria", { name: bot.name })} aria-haspopup="menu"
          className="hidden rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink touch:block"
          onClick={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            setAt({ left: bounds.left, top: bounds.bottom });
          }}>
          <Ellipsis size={14} aria-hidden="true" />
        </button>
      )}
      {onRemoveBot && bot.removable !== false && (
        <button
          type="button"
          aria-label={t("channelMembers.remove", { name: bot.name })}
          onClick={() => onRemoveBot?.(bot.id)}
          className="rounded-md p-1 text-ink-secondary hover:bg-control hover:text-ink"
        >
          <X size={14} />
        </button>
      )}
      {at && onSetLead && createPortal(
        <div ref={menuRef} role="menu" aria-label={bot.name} className={`${MENU_SURFACE} fixed z-[80]`}
          style={at} onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Tab") {
              if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
              setAt(null);
              rowRef.current?.focus();
            }
          }}>
          <button type="button" role="menuitem" data-make-lead="" autoFocus className={MENU_ROW}
            aria-label={t("groupPanel.lead.makeAria", { name: bot.name })}
            onClick={() => { setAt(null); rowRef.current?.focus(); onSetLead(bot.id); }}>
            {t("groupPanel.lead.make")}
          </button>
        </div>,
        document.body,
      )}
    </li>
  );
}
