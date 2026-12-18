// The Dots layout's profile card (interface presets, lot D5c of
// M-20261217-036, #8359), as the profile card of a dot in ChatGPT: under
// `panel: "card"` the bot's panel (BotSettingsDialog) floats under the
// conversation's top bar. Each part is the piece the panel already has: the
// head (mascot, name, state), Call (the bot's own call button) and its Slack
// app, its computers (ComputerCard with its Works on menu, then this
// computer's own row from Settings > Computer), its recent work
// (BotTaskSection) and its Library (LibraryTab, opened in place). The
// computers and the recent work are the panel's own sections, drawn by
// BotPanelSections: they follow the botPanelSections zone (D-20261127-004),
// hidden, order and Customize blocks, as the column does. A click outside,
// Escape (the panel's own) or the profile button closes it.
import { ChevronRight, ExternalLink, Settings } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { cn } from "@/lib/cn";
import { useDesktopBridgeStatus } from "@/lib/desktop-bridge";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import type { Bot } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { BotAvatar } from "./Avatar";
import { BotPanelSections } from "./bot-settings/BotPanelLayout";
import { CallButton } from "./CallView";
import { BotTaskSection } from "./bot-settings/BotTaskSection";
import { ComputerCard } from "./bot-settings/ComputerCard";
import { LibraryTab } from "./bot-settings/LibraryTab";
import { ComputerAccessRow } from "./settings/BotWorkplaceSettings";
import { ComputerMacControlRow } from "./settings/ComputerMacControlRow";

/** What a press on these keeps the card open for: the profile button and the dot (they toggle it), and the menus and windows its parts open. */
const KEEPS_OPEN = '[data-chat-bot-panel], [data-dots-thread-head], [role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';
/** The card's pills: Call and Slack side by side. */
const PILL = "flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-inset px-3 text-[14px] font-medium text-ink hover:bg-raised-hover";
/** Call's own button fills its pill, the bar's bare look (a call in progress keeps its red). */
const CALL_DRESS = "[&>div]:contents [&>div>button:not(.bg-danger)]:bg-transparent [&>div>button:not(.bg-danger)]:text-ink [&>div>[role=group]]:top-full [&>div>[role=group]]:bottom-auto [&>div>[role=group]]:mb-0 [&>div>[role=group]]:mt-2";
/** The parts at the card's measure: their own headings in the card's small grey, their cards flat. */
const PART_DRESS = "[&_h2]:text-[13px] [&_h3]:text-[13px] [&_[data-settings-row]]:px-0";
/** The panel's sections at the card's measure: the card's own gap, none of the column's margins. */
const SECTIONS_DRESS = "gap-4 px-0 pb-0 max-lg:px-0";

/** The layout's panel is the profile card (BotSettingsDialog reads it here, one import line of its own). */
export function useDotsProfileCard(): boolean {
  return useInterfaceLayout().panel === "card";
}

export function DotsProfileCard({ bot, computer, slackUrl, onClose }: {
  bot: Bot;
  /** The Computer section's props, or null where the panel does not offer it. */
  computer: Omit<ComponentProps<typeof ComputerCard>, "bot"> | null;
  slackUrl: string | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dispatch = useStoreDispatch();
  const bridge = useDesktopBridgeStatus();
  const [library, setLibrary] = useState(false);
  // just under the conversation's top bar, whatever the skin's frame and the window's chrome
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const bar = document.querySelector("[data-dots-bar]");
      const frame = ref.current?.offsetParent;
      setTop(bar && frame ? bar.getBoundingClientRect().bottom - frame.getBoundingClientRect().top + 6 : null);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  const working = Boolean(bot.busy) || (bot.tasks ?? []).some((task) => task.activity === "working");
  useEffect(() => {
    const away = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || ref.current?.contains(target) || target.closest(KEEPS_OPEN)) return;
      onClose();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);
  return (
    <div ref={ref} role="dialog" aria-label={bot.name} data-dots-profile-card="" data-panel-card={bot.id} style={top === null ? undefined : { top, maxHeight: `calc(100% - ${top + 12}px)` }}
      className="absolute right-3 top-14 z-40 flex [--bot-panel-bg:var(--color-raised)] max-h-[calc(100%-4.5rem)] w-[340px] max-w-[calc(100%-1.5rem)] flex-col gap-4 overflow-y-auto rounded-[20px] bg-raised p-4 shadow-[0_0_0_1px_var(--color-hairline),0_12px_32px_rgb(0_0_0/0.14)]">
      <div data-dots-card-head="" className="flex items-center gap-3">
        <BotAvatar bot={bot} size={56} fillBox />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-[17px] font-semibold text-ink">{bot.name}</span>
          <span className="text-[14px] text-ink-secondary">{t(working ? "chat.activity.working" : "presence.online")}</span>
        </span>
        {/* the bot's page, as the column's gear: its settings stay one click away */}
        <button type="button" data-bot-panel-gear="" aria-label={t("botPanel.editPersona")} title={t("botPanel.editPersona")} onClick={() => dispatch({ type: "openPersonaEditor", botId: bot.id, section: "overview" })}
          className="ml-auto flex size-8 shrink-0 items-center justify-center self-start rounded-full text-ink-secondary hover:bg-raised-hover hover:text-ink"><Settings size={17} strokeWidth={1.75} aria-hidden="true" /></button>
      </div>
      <div className="flex gap-2">
        {/* the word is the button's: a press on it presses the call button */}
        <span className={cn(PILL, CALL_DRESS, "relative cursor-pointer")}
          onClick={(event) => { if (!(event.target as Element).closest("button, [role=group]")) event.currentTarget.querySelector<HTMLButtonElement>("[data-call-target]")?.click(); }}>
          <CallButton bot={bot} /><span aria-hidden="true">{t("floatingBots.menu.call")}</span>
        </span>
        {slackUrl && <a href={slackUrl} target="_blank" rel="noopener noreferrer" title={t("botSlack.manage")} className={PILL}>{t("botProfile.channel.slack")}<ExternalLink size={13} aria-hidden="true" /></a>}
      </div>
      <BotPanelSections className={SECTIONS_DRESS} offered={{
        ...(computer ? { computer: (
          <div data-dots-card-computers="" className={cn("flex flex-col gap-2", PART_DRESS)}>
            <ComputerCard bot={bot} {...computer} />
            {bridge ? <ComputerAccessRow status={bridge} /> : <ComputerMacControlRow />}
          </div>
        ) } : {}),
        taskList: <div className={PART_DRESS}><BotTaskSection botId={bot.id} /></div>,
      }} />
      <div className="border-t border-hairline pt-3">
        <button type="button" data-dots-card-library="" aria-expanded={library} onClick={() => setLibrary((open) => !open)}
          className="flex w-full items-center gap-1 text-[13px] text-ink-secondary hover:text-ink">
          {t("botPanel.tab.library")}<ChevronRight size={14} aria-hidden="true" className={cn("ml-auto transition-transform", library && "rotate-90")} />
        </button>
        {library && <div className="-mx-4"><LibraryTab bot={bot} /></div>}
      </div>
    </div>
  );
}
