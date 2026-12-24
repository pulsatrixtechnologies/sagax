// A collapsed bot-to-bot run: one quiet chip in the transcript, the lines
// themselves in a sheet that fills the chat column. The messages stay
// stored; this only changes how they are drawn.
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight } from "lucide-react";
import { formatTime, useStoreOptional, type Bot } from "@/state/store";
import { showToolCallRows } from "@/lib/tool-activity-rows";
import { ConversationLink } from "./ConversationLink";
import { PartyAvatar } from "./PartyAvatar";
import { activeLocale, t } from "@/lib/i18n";
import { MAUS_COLORS, mausInk, type MausColor } from "@/lib/mascot";
import { botBubbleVars } from "@/lib/bubble-colors";
import { chatBubbleWidth, useChatBubbleWidthClasses, useChatColumnClass } from "@/lib/chat-bubble-width";
import { prefersWideBubble } from "@/lib/rich-blocks";
import { runCorners } from "@/lib/room-authors";
import { useApprovalLayer } from "@/lib/approval-visibility";
import { cn } from "@/lib/cn";
import { CHAT_PILL_AVATAR_PX, CHAT_PILL_TEXT_CLASS, useChatWindow, WindowHeaderPill } from "./BotHeaderPill";
import { CHAT_UNDER_BAR_PAD, ChatBottomEdge, ChatHeaderBar } from "./ChatHeaderBar";
import { WindowCloseButton } from "./WindowCloseButton";
import { PILL } from "./SettingsPrimitives";
import { getExchangeColumnHost, setExchangeColumnHost, subscribeExchangeColumnHost } from "@/lib/exchange-column-host";
import { ChatMarkdown, CODE_BUBBLE_COLLAPSE_LINES } from "./ChatMarkdown";
import { ClusterLabel } from "./ClusterLabel";
import { MessageBoundary } from "./MessageBoundary";
import { ExpandableText } from "./ExpandableText";
import { BOTTOM_FOLLOW_THRESHOLD, useBottomFollowResize } from "@/lib/bottom-follow";
import { ToolActivity, botNames } from "./ToolActivity";
import {
  exchangeBody,
  exchangeKey,
  exchangeSheetRow,
  exchangeSide,
  exchangeSpeaker,
  exchangeSubject,
  startsNewStretch,
  transcriptDateLabel,
  type ExchangeParty,
  type ExchangeRun,
} from "@/lib/bot-exchange";

// The open sheet is placed in this element (absolute inset-0), never on
// document.body, so the sidebar and the bot panel stay usable.
const ExchangeColumnContext = createContext<HTMLElement | null>(null);

export function ExchangeColumnProvider({ node, children }: { node: HTMLElement | null; children: ReactNode }) {
  useEffect(() => {
    setExchangeColumnHost(node);
    return () => {
      if (getExchangeColumnHost() === node) setExchangeColumnHost(null);
    };
  }, [node]);
  return <ExchangeColumnContext.Provider value={node}>{children}</ExchangeColumnContext.Provider>;
}

export function useExchangeColumn(): { node: HTMLElement | null; ref: (node: HTMLElement | null) => void } {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const ref = useCallback((next: HTMLElement | null) => {
    setNode((current) => (current === next ? current : next));
  }, []);
  return { node, ref };
}

/** Context column, else the registered chat-column host (bot panel sheets). */
export function useExchangePortalHost(): HTMLElement | null {
  const column = useContext(ExchangeColumnContext);
  const [host, setHost] = useState<HTMLElement | null>(() => getExchangeColumnHost());
  useEffect(() => subscribeExchangeColumnHost(() => setHost(getExchangeColumnHost())), []);
  return column ?? host;
}

function inkColor(color: string | undefined): MausColor {
  return color && mausInk(color) ? (color as MausColor) : "blue";
}

export function avatarBot(party: ExchangeParty, bots?: readonly Bot[]): { name: string; color: MausColor } & Partial<Bot> {
  const found = party.id ? bots?.find((bot) => bot.id === party.id) : undefined;
  if (found) return found;
  return { name: party.name, color: inkColor(party.color) };
}

/** Centered quiet date, the first line of a visible cluster. */
export function TranscriptDate({ at, now = Date.now() }: { at: number; now?: number }) {
  return (
    <div data-testid="transcript-date" className="py-3 text-center text-[13px] text-ink-secondary">
      {transcriptDateLabel(
        at,
        now,
        { today: t("chat.day.today"), yesterday: t("chat.day.yesterday") },
        activeLocale(),
        formatTime(at),
      )}
    </div>
  );
}

/** `loadError`: the thread's lines could not be read; `onRetry` reads them
 * again. With no line to show, the sheet says so rather than staying blank
 * (#1502). Routine runs reuse this sheet with an optional quiet meta line
 * under the header and its actions (Continue, Stop, …) in the footer row.
 * A bot-to-bot sheet (chrome "sheet", #3245): close is one "Close Chat" pill
 * at the bottom, in place of the composer, as in Grok Bot: alone and
 * centered, or last in the action row. A routine run's window is this
 * sheet too [M-20261125-040]. Chrome "window" (#2149) has the X at the top
 * and the chat's composer below; nothing opens with it now.
 * Escape closes both. */
export function ExchangeSheet({
  run,
  bots,
  onClose,
  loadError = false,
  onRetry,
  meta,
  subject,
  footer,
  pinned,
  testId = "bot-exchange-sheet",
  ariaLabel,
  chrome = "sheet",
  closeLabel,
}: {
  run: ExchangeRun;
  bots?: readonly Bot[];
  onClose: () => void;
  loadError?: boolean;
  onRetry?: () => void;
  /** Quiet status line under the header pill (routine runs). */
  meta?: ReactNode;
  /** The exchange's subject under the header pill (#4043): two lines at
   * most with "Show more"; unfolded, it moves to the top of the transcript
   * and scrolls with it, "Show less" folds it back. When it is the first
   * line's own text, only its first sentence shows. */
  subject?: string;
  /** Actions in a footer row (routine runs: Continue, Stop, …); its
   * children are the row's items. No row without them (#2149). */
  footer?: ReactNode;
  /** What waits on the person (a routine run's open approval or question,
   * 2026-11-04): pinned above the footer, answerable there, never more than
   * half the sheet. */
  pinned?: ReactNode;
  testId?: string;
  ariaLabel?: string;
  /** "sheet" (default): a bot-to-bot conversation or a routine run
   * [M-20261125-040], opaque header pill and one "Close Chat" pill at the
   * bottom, no X, no composer (#3245).
   * "window" (#2149): the floating bar with the X, ending above the chat's
   * composer, which stays usable. */
  chrome?: "sheet" | "window";
  /** The Close Chat pill's words (sheet chrome). */
  closeLabel?: string;
}) {
  const chatColumnClassName = useChatColumnClass();
  const bubbleWidths = useChatBubbleWidthClasses();
  const column = useExchangePortalHost();
  const approvalSlot = useApprovalLayer(20);
  // #2149 (JC 2026-11-06): the chat stays reachable under the window, its
  // composer included; a message sent there brings the chat back.
  // #3245: only a routine run's window does; a bot-to-bot sheet covers the
  // column down to its own Close Chat pill.
  const windowed = chrome === "window";
  const chatWindow = useChatWindow();
  const composerInset = windowed ? chatWindow?.composerInset ?? 0 : 0;
  const sentKey = chatWindow?.sentKey;
  const openedOn = useRef(sentKey);
  useEffect(() => {
    if (windowed && sentKey !== openedOn.current) onClose();
  }, [windowed, sentKey, onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      // An open menu off the footer (the routine run's ⋯) takes Escape first.
      if (document.querySelector("[data-anchored-popover]")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const fallback = run.ends[0];
  // #4171: the person's Settings > Tool calls, read where the main chat
  // reads it, for every window drawn here (a routine run, a bot-to-bot
  // exchange, a teammate's or a text message's request).
  const showToolCalls = showToolCallRows(useStoreOptional()?.state.config);
  // A tool step is never a line with a speaker: it is a chip, by the
  // chat's own rule (activityRowShown), or nothing at all.
  const rows = run.messages.flatMap((message) => {
    const shape = exchangeSheetRow(message, showToolCalls);
    return shape ? [{ message, shape }] : [];
  });
  const firstLine = rows.find((row) => row.shape === "line");
  const shownSubject = exchangeSubject(subject, firstLine ? exchangeBody(firstLine.message) : undefined);
  // #4043: folded, the subject stays under the pill (two lines at most);
  // open, it is the first thing of the transcript and scrolls with it.
  const [subjectOpen, setSubjectOpen] = useState(false);
  const subjectInHeader = !windowed && !subjectOpen;
  const scrollRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  // The newest line at the bottom on opening, as in any chat; a reader
  // who scrolls up stays where they are while lines arrive.
  const followingRef = useRef(true);
  const opened = useRef(false);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || rows.length === 0) return;
    if (!opened.current || followingRef.current) scroller.scrollTop = scroller.scrollHeight;
    opened.current = true;
  }, [rows.length]);
  useBottomFollowResize(scrollRef, logRef, followingRef, run.id);
  const toggleSubject = (open: boolean) => {
    setSubjectOpen(open);
    followingRef.current = !open;
  };
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !opened.current) return;
    // Open: read it from its start, in place under the header. Folded
    // back: the conversation again, newest at the bottom.
    scroller.scrollTop = subjectOpen ? 0 : scroller.scrollHeight;
  }, [subjectOpen]);
  const subjectText = (open: boolean) => shownSubject && (
    <ExpandableText
      text={shownSubject}
      lines={2}
      expanded={open}
      onToggle={toggleSubject}
      tone="quiet"
      moreLabel={t("botPanel.rules.showMore")}
      lessLabel={t("botPanel.rules.showLess")}
      testId="bot-exchange-subject"
    />
  );
  const pill = (
    <WindowHeaderPill label={run.ends.map((party) => party.name).join(" ⇄ ")}>
      {run.ends.map((party, index) => {
        const bot = avatarBot(party, bots);
        // The bot's title goes under its name, never "Name · Title".
        const title = windowed ? "" : (bot.title ?? "").trim();
        return (
          <span key={`${party.id ?? party.name}:${index}`} className="flex min-w-0 items-center gap-1.5">
            {index > 0 && <ArrowLeftRight size={14} className="shrink-0 text-ink-tertiary" />}
            <PartyAvatar id={party.id} bot={bot} size={CHAT_PILL_AVATAR_PX} />
            {/* the pill's type (#4163): 14px medium in the primary ink, as the
                reference's exchange row; the sheet keeps its title stacked */}
            {title ? (
              <span data-exchange-party="" className="flex min-w-0 flex-col items-start text-left">
                <span className="block max-w-full truncate whitespace-nowrap text-[14px] font-medium leading-[17px] text-ink">{party.name}</span>
                <span data-exchange-party-title="" className="block max-w-full truncate whitespace-nowrap text-[11.5px] font-normal leading-[14px] text-ink-secondary">{title}</span>
              </span>
            ) : (
              <span data-exchange-party="" className={cn("min-w-0 truncate whitespace-nowrap", CHAT_PILL_TEXT_CLASS)}>{party.name}</span>
            )}
          </span>
        );
      })}
    </WindowHeaderPill>
  );
  const sheet = (
    <div
      className={cn(
        "absolute z-20 flex min-h-0 flex-col bg-app",
        windowed ? "inset-x-0 top-0" : "inset-0",
      )}
      style={windowed ? { bottom: composerInset } : undefined}
      data-approval-layer=""
      data-exchange-chrome={chrome}
      role="dialog"
      aria-modal="false"
      aria-label={ariaLabel ?? t("chat.exchange.open", { count: run.messages.length, name: run.party.name })}
      data-testid={testId}
      data-chat-window=""
      onClick={onClose}
    >
      {windowed ? (
        /* The same floating bar as the bot chat (ChatHeaderBar): the X at the
           left, the 40px pill centered, the transcript scrolling under both
           with the chat's top fade (2026-11-06, hotfix 0.8.57). */
        <ChatHeaderBar
          data-exchange-header=""
          className="pl-14 sm:pl-14"
          onClick={(event) => event.stopPropagation()}
          center={pill}
        >
          <WindowCloseButton onClose={onClose} data-testid="bot-exchange-close" />
        </ChatHeaderBar>
      ) : (
        /* #3245: a bot-to-bot sheet. The header is an opaque band of its
           own, the pill centered; the lines scroll below it, never under it. */
        <div
          data-exchange-header=""
          className="relative flex shrink-0 flex-col items-center gap-1.5 bg-app px-4 pb-3 pt-3"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="flex min-w-0 max-w-full justify-center">{pill}</div>
          {meta && <div data-exchange-meta className="max-w-[min(92%,36rem)] px-4 text-center text-[12px] text-ink-secondary">{meta}</div>}
          {subjectInHeader && shownSubject && <div data-exchange-meta className="w-full max-w-[min(92%,36rem)] px-4 text-center text-[12px] text-ink-secondary">{subjectText(false)}</div>}
        </div>
      )}
      <div ref={approvalSlot} className={cn(chatColumnClassName, "w-full px-4 empty:hidden")} />
      {/* The same pane and column as a 1:1 chat (ChatView): the gutter, the
          chat column, Geist at 13px, the Markdown renderer and the bubble
          widths, so the lines use the room a wider window gives. The scroll
          ends above the opaque footer band; no message text sits under it. */}
      <div
        ref={scrollRef}
        className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-4", windowed && CHAT_UNDER_BAR_PAD)}
        data-testid="bot-exchange-scroll"
        onScroll={(event) => {
          const el = event.currentTarget;
          followingRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_FOLLOW_THRESHOLD;
        }}
      >
      <div ref={logRef} className={cn(chatColumnClassName, "py-6")} role="log" aria-live="off" onClick={(event) => event.stopPropagation()}>
        {windowed && meta && <div data-exchange-meta className="mx-auto mb-4 max-w-[min(92%,36rem)] px-4 text-center text-[12px] text-ink-secondary">{meta}</div>}
        {!subjectInHeader && shownSubject && <div data-exchange-meta className="mx-auto mb-4 max-w-[min(92%,36rem)] px-4 text-center text-[12px] text-ink-secondary">{subjectText(subjectOpen)}</div>}
        {loadError ? (
          <div role="alert" data-testid="bot-exchange-error" className="flex flex-col items-center gap-2 py-8 text-center text-[13px] text-ink-secondary">
            <p>{t("chat.exchange.loadError")}</p>
            {onRetry && (
              <button type="button" data-testid="bot-exchange-retry" onClick={onRetry} className="rounded-full bg-raised px-3 py-1 text-[12.5px] text-ink hover:bg-raised-hover">
                {t("chat.retry")}
              </button>
            )}
          </div>
        ) : rows.length === 0 && (
          <p role="status" data-testid="bot-exchange-empty" className="py-8 text-center text-[13px] text-ink-secondary">
            {t("chat.exchange.empty", { name: run.party.name })}
          </p>
        )}
        {rows.map(({ message, shape }, index) => {
          const previous = rows[index - 1];
          const next = rows[index + 1];
          const newStretch = startsNewStretch(previous?.message.at, message.at);
          const stamp = newStretch && <TranscriptDate at={message.at} />;
          if (shape === "tool") {
            const failed = message.tool?.ok === false;
            return (
              <div key={message.id} className="contents">
                {stamp}
                <div data-mid={message.id} data-exchange-step={failed ? "error" : "ok"} className={cn("ps-4", failed && "rounded-lg bg-danger/10 py-1")}>
                  <ToolActivity tool={message.tool!} nameOf={botNames(bots)} defaultOpen={failed} />
                </div>
              </div>
            );
          }
          const speaker = exchangeSpeaker(message, fallback);
          const bot = avatarBot(speaker, bots);
          // The first bot of the header answers like a bot in a 1:1; the
          // other takes the person's side, in its own colour (botBubbleVars).
          const end = exchangeSide(speaker, fallback) === "end";
          const sameAuthor = (row: typeof previous) =>
            row?.shape === "line" && exchangeKey(exchangeSpeaker(row.message, fallback)) === exchangeKey(speaker);
          const joinsAbove = !newStretch && sameAuthor(previous);
          const joinsBelow = Boolean(next) && !startsNewStretch(message.at, next!.message.at) && sameAuthor(next);
          const text = exchangeBody(message);
          const width = bubbleWidths[chatBubbleWidth({ terminal: false, wide: Boolean(text) && prefersWideBubble(text) })];
          const time = (
            <span data-exchange-time="" className="self-end pb-1 text-[11px] tabular-nums text-ink-tertiary opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 touch:opacity-100">
              {formatTime(message.at)}
            </span>
          );
          return (
            <div key={message.id} className="contents">
              {stamp}
              {!joinsAbove && <ClusterLabel bot={bot as Bot} name={speaker.name} color={bot.color} end={end} partyId={speaker.id} />}
              <div
                data-mid={message.id}
                data-side={end ? "end" : "start"}
                className={cn("group flex w-full flex-col", end ? "items-end" : "items-start", joinsAbove && "-mt-2")}
                style={end ? (botBubbleVars(MAUS_COLORS[bot.color]) as CSSProperties) : undefined}
              >
                <div className={cn("flex w-full items-end gap-1.5", end ? "justify-end" : "justify-start")}>
                  {end && time}
                  <div
                    data-chat-bubble
                    className={cn(
                      "rounded-[18px] px-3 py-[7px] text-[13px] leading-5",
                      width,
                      end ? "bg-bubble-user" : "bg-bubble-bot text-ink",
                      runCorners(end ? "end" : "start", joinsAbove, joinsBelow),
                    )}
                    title={new Date(message.at).toLocaleString(activeLocale())}
                  >
                    <MessageBoundary fallbackText={text}>
                      <ChatMarkdown text={text} botId={speaker.id} collapseCodeAfter={CODE_BUBBLE_COLLAPSE_LINES} />
                    </MessageBoundary>
                  </div>
                  {!end && time}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      </div>
      {windowed ? (
        /* #2149: the X at the top closes; the chat's composer stays below
           the window. A routine run's actions keep their row (narrow widths
           wrap it in order, centered). The bottom edge carries the chat's
           fade over the transcript's end, with or without a row. */
        <ChatBottomEdge onClick={(event) => event.stopPropagation()}>
          {pinned && (
            <div data-exchange-pinned className="max-h-[50vh] overflow-y-auto overscroll-y-contain bg-app px-4 pb-2">
              <div className={chatColumnClassName}>{pinned}</div>
            </div>
          )}
          {footer && (
            <div
              data-exchange-footer=""
              className="flex flex-wrap items-center justify-center gap-2 bg-app px-4 py-3"
            >
              {footer}
            </div>
          )}
        </ChatBottomEdge>
      ) : (
        <>
          {pinned && (
            <div data-exchange-pinned className="max-h-[50%] shrink-0 overflow-y-auto overscroll-y-contain bg-app px-4 pb-2" onClick={(event) => event.stopPropagation()}>
              <div className={chatColumnClassName}>{pinned}</div>
            </div>
          )}
          {/* In place of the composer, as in Grok Bot (#3245): one centered
              "Close Chat" pill; actions, when any, come first in the same row
              (narrow widths wrap it in order, centered). Escape closes too. */}
          <div
            data-exchange-footer={footer ? "" : undefined}
            className={cn(
              "flex shrink-0 flex-wrap items-center justify-center gap-2 bg-app px-4",
              footer ? "border-t border-hairline/40 py-3" : "pb-4 pt-2",
            )}
            onClick={(event) => event.stopPropagation()}
          >
            {footer}
            <button
              type="button"
              data-testid="bot-exchange-close"
              data-exchange-close-chat=""
              onClick={onClose}
              className={cn(PILL, !footer && "px-4 font-medium")}
            >
              {closeLabel ?? t("chat.exchange.closeChat")}
            </button>
          </div>
        </>
      )}
    </div>
  );
  // A column host (ChatView, GroupView, or the shared host) is the containing
  // block. Without one (unit render) the sheet stays in place, still not
  // viewport-fixed.
  return column ? createPortal(sheet, column) : sheet;
}

export function BotExchangeChip({
  run,
  bots,
  forceOpen = false,
  onGo,
}: {
  run: ExchangeRun;
  bots?: readonly Bot[];
  /** A search hit inside the run opens the sheet, the same way a folded tool run does. */
  forceOpen?: boolean;
  /** Opens that bot's conversation. False when there is no conversation to open, and the sheet stays. */
  onGo?: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (forceOpen) setHeld(false);
  }, [forceOpen]);
  const shown = open || (forceOpen && !held);
  const party = avatarBot(run.party, bots);
  return (
    <ConversationLink
      bot={party}
      agentId={run.party.id}
      name={run.party.name}
      color={party.color}
      testId="bot-exchange-chip"
      label={t("chat.goToConversationWith", { name: run.party.name })}
      onClick={() => {
        if (onGo?.()) return;
        setHeld(false);
        setOpen(true);
      }}
    >
      {shown && (
        <ExchangeSheet
          run={run}
          bots={bots}
          onClose={() => {
            setOpen(false);
            setHeld(true);
          }}
        />
      )}
    </ConversationLink>
  );
}
