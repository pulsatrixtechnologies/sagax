// The Dots layout's conversation (interface presets, lot D5b of
// M-20261217-036, #8353), as the thread of Dots in ChatGPT: the dot at the
// head of its thread, its name in a small pill under its mascot, inside the
// top bar so it never covers the thread's first line; at the bar's right end
// "…" (the conversation's own menu) and the profile (the bot's panel) in the
// header zone's order, then Call (the voice conversation) and the side pane
// (the bot's screen, ⌘⇧B); an
// empty conversation meets the bot, its large mascot over its name and
// description (EmptyChat). ChatViewHeader and EmptyChat read the layout's
// `top` and `empty`; this file holds only what Dots dresses them with.
import { PanelRight, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { toggleScreenPanel, useScreenPanelOpen } from "@/lib/screen-panel";
import type { Bot } from "@/state/store";
import { BotAvatar } from "./Avatar";
import { CallButton } from "./CallView";

/** The layout's top is the dot at the head of its thread (ChatViewHeader reads it here, one import line of its own). */
export function useDotsThreadHead(): boolean {
  return useInterfaceLayout().top === "threadHead";
}

/** An empty conversation meets the bot (EmptyChat reads it here). */
export function useDotsMeet(): boolean {
  return useInterfaceLayout().empty === "meet";
}

/** The bar's buttons: a bare glyph on the bar's ground, the header's disc on hover. */
export const DOTS_BAR_BUTTON = "flex size-9 shrink-0 items-center justify-center rounded-full border-0 bg-transparent text-ink-secondary outline-none transition-colors hover:bg-circle-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-focus";
/** Call wears the bar's look, never the composer's filled circle (a call in progress keeps its red), and its help opens under the bar. */
const DOTS_CALL_DRESS = "[&>div>button:not(.bg-danger)]:bg-transparent [&>div>button:not(.bg-danger)]:text-ink-secondary [&>div>button:not(.bg-danger):hover]:bg-circle-hover [&>div>button]:size-9 [&>div>[role=group]]:top-full [&>div>[role=group]]:bottom-auto [&>div>[role=group]]:mb-0 [&>div>[role=group]]:mt-2";
/** The meet screen's name and description at Dots' sizes. */
const DOTS_MEET_DRESS = "gap-2 py-16 [&>:nth-child(2)]:text-[28px] [&>:nth-child(2)]:leading-9 [&>:nth-child(3)]:max-w-[440px] [&>:nth-child(3)]:text-[15px]";

export function DotsThreadHead({ bot, panelOpen, onOpen }: { bot: Bot; panelOpen: boolean; onOpen: () => void }) {
  return (
    <button type="button" data-dots-thread-head="" aria-expanded={panelOpen} title={t(panelOpen ? "chat.closePanel" : "chat.openPanel")} onClick={onOpen}
      className="-my-2 flex flex-col items-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-focus">
      <BotAvatar bot={bot} size={34} fillBox />
      <span className="relative z-[1] -mt-1 max-w-[200px] truncate rounded-full bg-raised px-2 py-px text-[12.5px] font-medium leading-4 text-ink [box-shadow:var(--thread-pill-shadow)]">{bot.name}</span>
    </button>
  );
}

/** The profile (the bot's panel), the header zone's `botPanel` under Dots. */
export function DotsProfileButton({ panelOpen, onTogglePanel }: { panelOpen: boolean; onTogglePanel: () => void }) {
  const profile = t(panelOpen ? "chat.closePanel" : "chat.openPanel");
  return (
    <button type="button" data-chat-bot-panel="" aria-expanded={panelOpen} aria-label={profile} title={profile} onClick={onTogglePanel} className={cn(DOTS_BAR_BUTTON, panelOpen && "bg-circle-hover text-ink")}>
      <UserRound size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** The bar's right end: the header zone's controls ("…", a call in
 * progress, the profile), in the zone's order and as the person hid them
 * in Customize (D-20261127-004, ChatViewHeader's wrapControl), then Call
 * and the side pane, which are the layout's own. */
export function DotsBarActions({ bot, controls }: { bot: Bot; controls: ReactNode }) {
  const screenOpen = useScreenPanelOpen();
  const screen = t(screenOpen ? "screenPanel.close" : "shortcuts.item.toggleScreenPanel");
  return (
    <div data-dots-bar="" className="flex items-center gap-1">
      {controls}
      <span data-dots-call="" className={DOTS_CALL_DRESS}><CallButton bot={bot} /></span>
      <button type="button" data-dots-screen-pane="" aria-pressed={screenOpen} aria-label={screen} title={screen} onClick={toggleScreenPanel} className={cn(DOTS_BAR_BUTTON, screenOpen && "bg-circle-hover text-ink")}>
        <PanelRight size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}

/** EmptyChat's own classes, dressed for the meet screen. */
export function dotsMeetClass(base: string, meet: boolean): string {
  return cn(base, meet && DOTS_MEET_DRESS);
}

export function DotsMeetFace({ bot }: { bot: Bot }) {
  return <span data-dots-meet-face="" className="mb-2"><BotAvatar bot={bot} size={120} fillBox /></span>;
}
