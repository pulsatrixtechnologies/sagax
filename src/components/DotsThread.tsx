import { useDesktopStrip } from "./DesktopCapabilities";
import { BotPanelHeadButtons } from "./bot-settings/BotPanelLayout";
import { appendComposerDraft } from "@/lib/drafts";
import { Map, CalendarDays, ChevronDown, PanelRight, UserRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { clipAtWord } from "../../shared/plain-text";
import { plainPreviewText } from "@/lib/plain-preview";
import { useSharedClock } from "@/lib/shared-clock";
import { TranscriptDate } from "./BotExchangeChip";
import { useBotReplyBubbleClass } from "@/lib/bot-reply-bubbles";
import { CHAT_BUBBLE_TEXT_CLASS, useChatBubbleWidthClasses } from "@/lib/chat-bubble-width";
import { cn } from "@/lib/cn";
import { threadTitleForDisplay } from "@/lib/untitled-thread-title";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { toggleScreenPanel, useScreenPanelOpen } from "@/lib/screen-panel";
import type { Bot } from "@/state/store";
import { DOTS_RENAME_CHAT } from "@/lib/layout-chords";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { RenameTitle } from "./RenameTitle";
import { BotAvatar } from "./Avatar";
import { MENU_ROW } from "./menu-look";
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

export function DotsThreadHead({ bot, panelOpen, onOpen, passive }: { passive?: boolean; bot: Bot; panelOpen: boolean; onOpen: () => void }) {
  const dispatch = useStoreDispatch();
  const strip = useDesktopStrip();
  const work = useStoreSelector(state => panelOpen && state.dotsWorkBotId === bot.id);
  const side = useStoreSelector(state => state.selectedId !== bot.id);
  const [renaming, setRenaming] = useState<string | null>(null);
  useEffect(() => {
    const rename = (event: Event) => {
      if ((event as CustomEvent<string>).detail === bot.threadId) setRenaming(bot.threadId);
    };
    window.addEventListener(DOTS_RENAME_CHAT, rename);
    return () => {
      window.removeEventListener(DOTS_RENAME_CHAT, rename);
      setRenaming(null);
    };
  }, [bot.threadId]);

  // The pill normally names the bot. The shortcut edits only the open thread.
  const task = renaming === bot.threadId && bot.tasks?.find((entry) => entry.threadId === renaming);
  if (task) return (
    <RenameTitle
      value={threadTitleForDisplay(task.title)}
      forceEditing
      inputLabel={t("task.renameAria")}
      maxLength={80}
      inputClassName="w-52 rounded-lg bg-raised px-2 py-1 text-sm ring-2 ring-focus"
      onEditingChange={(editing) => { if (!editing) setRenaming(null); }}
      onCommit={(title) => dispatch({ type: "renameTask", botId: bot.id, threadId: task.threadId, title })}
    />
  );
  const face = <BotAvatar bot={bot} size={34} fillBox />;
  const dress = "flex min-w-0 max-w-[200px] items-center gap-2 text-[15px] font-medium text-ink";
  if (passive) return <span className={dress}>{face}<span className="max-w-full truncate">{bot.name}</span></span>;
  return (
    <span data-dots-thread-head="" className={dress}>
      <BotPanelHeadButtons inline offered={{
        dotsWork: <button type="button" data-dots-open-work="" aria-expanded={work} aria-label={dotsTitle(bot.name, true)}
          className="flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-circle-hover"
          onClick={() => {
            if (side && !panelOpen) onOpen();
            dispatch({ type: "toggleSettings", open: !work, dotsWork: true, ...(side ? {} : { owner: null }) });
          }}>{face}</button>,
        dotsName: <button type="button" data-dots-open-profile="" aria-expanded={panelOpen && !work}
          aria-label={strip ? t(panelOpen && !work ? "chat.closePanelAria" : "chat.openPanelAria", { name: bot.name }) : dotsTitle(bot.name, false)}
          onClick={() => work ? dispatch({ type: "toggleSettings", open: true }) : onOpen()}
          className="flex min-h-10 min-w-0 max-w-full items-center gap-1 rounded-xl hover:bg-circle-hover">
          <span className="truncate">{bot.name}</span><ChevronDown size={13} aria-hidden="true" className="shrink-0" />
        </button>,
      }} />
    </span>
  );
}

export function dotsTitle(name: string, work: boolean) {
  const elide = /^[aeiouyàâéèêëîïôùûüœ]/i.test(name);
  return t(work ? elide ? "dots.workVowel" : "delegation.workOf" : elide ? "dots.profileVowel" : "personProfile.title", { name });
}

/** The profile (the bot's panel), the header zone's `botPanel` under Dots. */
export function DotsProfileButton({ panelOpen, onTogglePanel }: { panelOpen: boolean; onTogglePanel: () => void }) {
  const dispatch = useStoreDispatch();
  const work = useStoreSelector(state => panelOpen && state.dotsWorkBotId === state.selectedId);
  panelOpen = panelOpen && !work;
  const profile = t(panelOpen ? "chat.closePanel" : "chat.openPanel");
  return (
    <button type="button" data-chat-bot-panel="" aria-expanded={panelOpen} aria-label={profile} title={profile} onClick={work ? () => dispatch({ type: "toggleSettings", open: true }) : onTogglePanel} className={cn(DOTS_BAR_BUTTON, panelOpen && "bg-circle-hover text-ink")}>
      <UserRound size={18} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

/** The bar's right end: the header zone's controls ("…", a call in
 * progress, the profile), in the zone's order and as the person hid them
 * in Customize (D-20261127-004, ChatViewHeader's wrapControl), then Call
 * and the side pane, which are the layout's own. */
export function DotsBarActions({ bot, controls, closeMenu }: { bot: Bot; controls: ReactNode; closeMenu?: () => void }) {
  const screenOpen = useScreenPanelOpen();
  const screen = t(screenOpen ? "screenPanel.close" : "shortcuts.item.toggleScreenPanel");
  if (closeMenu) return (
    <>
      <div data-dots-call="">
        <CallButton bot={bot} menu onStart={closeMenu} />
      </div>
      <button type="button" role="menuitem" data-dots-screen-pane="" aria-pressed={screenOpen}
        onClick={() => { toggleScreenPanel(); closeMenu(); }} className={MENU_ROW}>
        <PanelRight size={16} aria-hidden="true" />{screen}
      </button>
    </>
  );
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

// The welcome is outside model history. Offer help without asking a
// question, including when the profile itself opens with a question.
function welcomeDescription(raw: string): string {
  const first = plainPreviewText(raw).split(/(?<=[.!?…])\s+/, 1)[0] ?? "";
  if (!first || /[?？]/.test(first)) return "";
  const line = clipAtWord(first, 160);
  return /[.!…]$/.test(line) ? line : line + ".";
}

export function DotsWelcome({ bot }: { bot: Bot }) {
  const at = useSharedClock(60_000);
  const bubble = useBotReplyBubbleClass();
  const widths = useChatBubbleWidthClasses();
  const projectId = bot.tasks?.find(task => task.threadId === bot.threadId)?.projectId;
  const project = projectId && plainPreviewText(bot.projects?.find(item => item.id === projectId)?.name ?? "");
  const role = clipAtWord(plainPreviewText(bot.title ?? ""), 80);
  const suggestion = project ? t("chat.welcome.project", { project: clipAtWord(project, 100) })
    : role ? t("chat.welcome.role", { role })
    : t("chat.welcome.plan");
  const suggest = (key: "dots.checkPlan" | "dots.visit", Icon: typeof Map) => (
    <button type="button" data-dots-suggestion="" className="flex min-h-11 items-center gap-2 rounded-full border border-hairline px-4 text-sm hover:bg-hover"
      onClick={() => appendComposerDraft(`bot:${bot.id}:${bot.threadId}`, t(key) + " · " + project)}>
      <Icon size={16} aria-hidden="true" />{t(key)}
    </button>
  );
  const description = welcomeDescription(bot.description ?? "");
  return (
    <div data-dots-meet="" className="flex flex-col gap-3">
      <TranscriptDate at={at} />
      <div data-chat-bubble="" role="article" aria-label={t("step.messageFrom", { name: bot.name })}
        className={cn(CHAT_BUBBLE_TEXT_CLASS, widths.fit, bubble, "self-start rounded-[18px] text-ink [overflow-wrap:anywhere]")}>
        {t("chat.welcome.intro")} {bot.name}. {description && description + " "}{suggestion}
      </div>
      {project && <div className="hidden flex-wrap gap-2 sm:flex">
        <BotPanelHeadButtons inline offered={{
          dotsPlan: suggest("dots.checkPlan", Map),
          dotsVisit: suggest("dots.visit", CalendarDays),
        }} />
      </div>}
    </div>
  );
}
