import { MENU_ROW } from "./menu-look";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { focusPlacement } from "@/lib/ui-layout/conversation-header-order";
import { openBotThread } from "@/state/store";
import { useShowThreads } from "@/lib/thread-preferences";
import { useLayoutEffect, useMemo, useRef } from "react";
import { ArrowLeft, ArrowUpRight, Users } from "lucide-react";
import { t } from "@/lib/i18n";
import { changeFocus, useFocusPins } from "@/lib/focus-pins";
import { isViewersPrimaryBot } from "@/lib/primary-bot";
import { viewerActorId } from "@/lib/viewer";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import type { Bot } from "@/state/store";
import { BotAvatar } from "./Avatar";
import { conversationJump, attentionOwnerName, crossBotPinnedThreads, type AttentionThread } from "./SidebarBotActivity";

function usePins() {
  const bots = useStoreSelector(s => s.bots);
  const groups = useStoreSelector(s => s.groups);
  const queued = useStoreSelector(s => s.pendingQueued);
  const pins = useMemo(() => crossBotPinnedThreads(bots, groups, queued), [bots, groups, queued]);
  return { bots, pins };
}

function Face({ bot, unread }: { bot?: Bot; unread?: boolean }) {
  return <span className="relative inline-flex shrink-0">
    {bot ? <BotAvatar bot={bot} size={30} /> : <Users size={28} aria-hidden="true" />}
    {unread && <span data-pin-unread="" className="absolute right-0 top-0 size-2 rounded-full bg-[var(--identity-blue,var(--color-unread))] ring-2 ring-panel"><span className="sr-only">{t("task.unread")}</span></span>}
  </span>;
}

// the same chip as its neighbours in the conversation's head (the sharing chip): one height, one weight, one surface
const pill = "window-no-drag inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-raised px-3 text-[14px] leading-5 text-ink shadow-[inset_0_0_0_1px_var(--circle-ring)] ui-press hover:bg-raised-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 transition-colors duration-ui ease-out-quint motion-reduce:transition-none";

export function FocusToggle({ closeMenu }: { closeMenu?: () => void } = {}) {
  const focused = useFocusPins();
  const { bots, pins } = usePins();
  const first = pins.find(pin => pin.task.unread) ?? pins[0];
  const label = t(focused ? "task.switch" : "ui.customize.item.focusPins");
  return <button type="button" data-pin-toggle="" title={label} aria-pressed={focused} role={closeMenu ? "menuitem" : undefined} className={closeMenu ? MENU_ROW : pill} onClick={() => { changeFocus(!focused); closeMenu?.(); }}>
    {focused ? <><ArrowLeft size={14} />{label}</> : <>
      {first && <Face bot={first.kind === "bot" ? bots.find(bot => bot.id === first.botId) : undefined} unread={first.task.unread} />}
      {label}<ArrowUpRight size={14} data-pin-arrow="" />
    </>}
  </button>;
}

export function FocusRail() {
  const { bots, pins } = usePins();
  // The row says the rail is over it, the way shell-facts writes the other facts (#11045): :has() on the row
  // would restyle the whole app at every change. The value rides along for the padding rules in focus-pins.css.
  const railHost = useRef<HTMLDivElement | null>(null);
  const rail = focusPlacement(useUiLayout().zones.conversationHeader, "pinRail");
  useLayoutEffect(() => {
    const host = railHost.current;
    const row = host?.parentElement?.closest<HTMLElement>(".app-shell-row");
    if (!host || !row) return;
    // Only a focused header switch hands off to the rail. A saved layout
    // or a change in Settings must leave the current field alone.
    const opener = document.activeElement?.closest<HTMLButtonElement>("[data-chathead-controls] button[data-pin-toggle]");
    row.setAttribute("data-focus-mode", rail);
    if (opener) host.querySelector<HTMLButtonElement>("[data-pin-toggle]")?.focus({ preventScroll: true });
    return () => {
      row.removeAttribute("data-focus-mode");
      if (host.contains(document.activeElement)) opener?.focus({ preventScroll: true });
    };
  }, [rail]);
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const viewer = useStoreSelector(s => viewerActorId(s.config));
  const selected = useStoreSelector(s => s.selectedId);
  const groupThread = useStoreSelector(s => s.groups.find(group => group.id === selected)?.threadId);
  const home = bots.find(bot => !bot.hidden && isViewersPrimaryBot(bot, viewer));
  function item(name: string, bot?: Bot, pin?: AttentionThread) {
    const owner = pin?.kind === "group" ? pin.groupId : bot?.id;
    if (!owner) return null;
    const label = pin ? [name, pin.task.title, pin.task.unread && t("task.unread")].filter(Boolean).join(" · ") : name;
    const current = selected === owner && (pin ? (bot?.threadId ?? groupThread) === pin.task.threadId : !pins.some(p => p.task.threadId === bot?.threadId));
    return <button type="button" key={pin ? owner + ":" + pin.task.threadId : "home"} title={label} aria-label={label}
      aria-current={current || undefined} data-focus-pin={pin?.task.threadId ?? "home"}
      className="ui-press flex shrink-0 flex-col items-center gap-1 rounded-xl p-1.5 text-ink hover:bg-raised aria-current:bg-accent/15"
      onClick={() => {
        const jump = pin ? conversationJump(pin, bots) : { type: "select" as const, id: owner };
        if (jump.type === "switchTask" && bot) openBotThread(dispatch, bot, jump.threadId, showThreads);
        else dispatch(jump);
      }}>
      <Face bot={bot} unread={pin?.task.unread} />
      <span className="max-w-14 truncate text-[11px] font-medium max-drawer:hidden">{name}</span>
    </button>;
  }
  return <div ref={railHost} data-focus-rail={rail} className="pointer-events-none absolute inset-0 z-30">
    <div className="pointer-events-auto absolute right-3 top-3"><FocusToggle /></div>
    {rail !== "hidden" && (home || pins.length > 0) && <nav aria-label={t("sidebar.pinnedThreads.title")}
      className="window-no-drag pointer-events-auto absolute left-3 top-1/2 flex max-h-[80%] -translate-y-1/2 flex-col gap-1 overflow-auto rounded-3xl border border-hairline bg-panel p-1 shadow-md max-drawer:top-1 max-drawer:max-w-[calc(100%-9rem)] max-drawer:translate-y-0 max-drawer:flex-row">
      {home && item(home.name, home)}
      {pins.map(pin => item(attentionOwnerName(pin), pin.kind === "bot" ? bots.find(bot => bot.id === pin.botId) : undefined, pin))}
    </nav>}
  </div>;
}
