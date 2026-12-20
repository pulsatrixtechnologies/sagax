// The `rounds` top of a layout (src/lib/interface-layout.ts, lot D4a of
// M-20261217-036, #8348): three round buttons over the conversation, as Claude Duet
// draws its header, each one a piece Sagax already has. The menu opens the
// topic drawer for the primary bot;
// the middle round is the bot of the open conversation, with the dot of its
// state, and opens its panel as the chat header's pill does; the last round
// is the account menu on the person's initials. A room keeps its own header,
// so the middle round stays empty there. The two free sides hold what the
// conversation's header bar held (rounds-slot.tsx): its pinned pages after
// the menu, its call chips and "…" before the account.
import type { Ref } from "react";
import { Menu } from "lucide-react";

import { BotAvatar } from "@/components/Avatar";
import { botPillActions } from "@/components/BotHeaderPill";
import { SidebarProfileMenu } from "@/components/SidebarProfileMenu";
import { StatusDot, type StatusDotTone } from "@/components/StatusDot";
import { CIRCLE_BUTTON } from "@/lib/circle-button";
import { cn } from "@/lib/cn";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import { agentStateForBot } from "@/lib/mascot";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";

const ROUND = cn(CIRCLE_BUTTON, "size-12 window-no-drag");

/** The bot's presence, as the person's own dot reads (PresenceDot's look):
 * waiting on the person, at work, or there. Read from the mascot's state,
 * the one function the avatar and the sidebar's mascot already follow. */
export function roundsPresence(bot: Bot): { tone: StatusDotTone; label: string } {
  const state = agentStateForBot(bot);
  if (state === "waiting") return { tone: "warning", label: t("sidebar.preview.waiting") };
  if (state === "working" || state === "thinking") return { tone: "accent", label: t("chat.activity.working") };
  return { tone: "success", label: t("presence.online") };
}

function PresenceRound({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const panelOwner = useStoreSelector((state) => state.panelOwner);
  const panelOpen = useStoreSelector((state) => (state.settingsOpen || state.computerOpen) && !state.panelOwner);
  const presence = roundsPresence(bot);
  // the chat header pill's own toggle (useChatViewPresence.tsx)
  const toggle = () => {
    if (panelOwner) dispatch({ type: "toggleSettings", open: true, owner: null });
    else for (const action of botPillActions(panelOpen)) dispatch(action);
  };
  return (
    <button
      type="button"
      data-rounds-presence=""
      aria-expanded={panelOpen}
      aria-label={`${bot.name} · ${presence.label} · ${panelOpen ? t("chat.closePanel") : t("chat.openPanel")}`}
      title={`${bot.name} · ${presence.label}`}
      onClick={toggle}
      className={cn(CIRCLE_BUTTON, "relative size-[76px] window-no-drag", panelOpen && "bg-circle-hover")}
    >
      <BotAvatar bot={bot} size={52} fillBox />
      <StatusDot tone={presence.tone} ringClassName="border-circle" sizeClassName="size-3" className="absolute bottom-[7px] right-[7px]" data={{ "data-rounds-presence-dot": presence.tone }} />
    </button>
  );
}

export function RoundsHeader({ botId, botListOpen, onOpenBotList, startRef, endRef }: {
  /** The open conversation's bot; none in a room or outside a conversation. */
  botId: string | undefined;
  botListOpen: boolean;
  onOpenBotList: () => void;
  startRef?: Ref<HTMLDivElement>;
  endRef?: Ref<HTMLDivElement>;
}) {
  const topics = useInterfaceLayout().left === "drawer";
  const bot = useStoreSelector((state) => (botId ? state.bots.find((candidate) => candidate.id === botId) : undefined));
  return (
    <div data-rounds-header="" className="window-drag relative z-[3] grid w-full shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-6 pb-2 pt-9">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" data-rounds-menu="" aria-label={topics ? t("botPanel.memory.topics") : t("app.openBotList")} aria-expanded={botListOpen} onClick={onOpenBotList} className={cn(ROUND, "shrink-0")}>
          <Menu size={20} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <div ref={startRef} data-rounds-start="" className="flex min-w-0 flex-1" />
      </div>
      {bot ? <PresenceRound bot={bot} /> : <span aria-hidden="true" className="size-[76px]" />}
      {/* Without the menu, Share and Watch need the full row below the three rounds. */}
      <div className="flex min-w-0 items-center justify-end gap-2 has-[[data-rounds-controls=pills]]:contents">
        <div ref={endRef} data-rounds-end="" className="flex min-w-0 justify-end has-[[data-rounds-controls=pills]]:col-span-3 has-[[data-rounds-controls=pills]]:row-start-2 has-[[data-rounds-controls=pills]]:justify-center" />
        <span data-rounds-account="" className={cn(ROUND, "col-start-3 row-start-1 shrink-0 justify-self-end overflow-hidden hover:bg-circle")}>
          <SidebarProfileMenu avatarOnly noticesInStack />
        </span>
      </div>
    </div>
  );
}
