import { useBotReplyBubbleClass } from "@/lib/bot-reply-bubbles";
// The reply a bot is writing right now, growing in its bubble (Settings >
// Appearance > Conversation > "Show replies as they are written",
// src/lib/stream-replies-preference.ts). It reads the store's per-frame
// stream (useStreaming: the engine's text deltas, merged on the server per
// 50 ms and on this page per animation frame), so it is the only part of the
// conversation that re-renders while the words arrive. The Markdown is cut
// into finished blocks and the one still growing (splitLiveMarkdown): each
// finished block keeps its memoized renderer, only the last one is parsed
// again. When the reply is done the settled message takes its place in the
// same commit (the store clears the stream with the message frame), and the
// final text is what stays: notifications and the transcript read that one.
// Off, or an engine that does not stream: nothing here, the reply appears
// whole as before. Every text the bot writes opens its bubble from its first
// word, short or long (#4437): the bot's words are never drawn in the
// working line, and the settled message keeps the bubble. A bot writing a
// piece in phases it declared (show_widget presentation writing) adds those
// phases at the top of the bubble (LiveWritingPhases); they go with the turn.
import { useContext, useLayoutEffect, useMemo, useRef, type MutableRefObject } from "react";
import { cn } from "@/lib/cn";
import { CHAT_BUBBLE_TEXT_CLASS, chatLiveFitClass, chatLiveRoomFitClass, chatLiveWideClass } from "@/lib/chat-bubble-width";
import { useChatWidth } from "@/lib/chat-width-preference";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { splitLiveMarkdown } from "@/lib/live-markdown-blocks";
import { EASE, MOTION_MS, prefersReducedMotion } from "@/lib/motion";
import { keepsReadingWidth, prefersWideBubble, startsTable } from "@/lib/rich-blocks";
import { usePacedLiveText } from "@/lib/stream-pacer";
import { roomThreadWorking } from "@/lib/room-threads";
import { useStreamReplies } from "@/lib/stream-replies-preference";
import type { MentionPeer } from "@/lib/mentions";
import type { AppState } from "@/state/store";
import { useSourceSelector, useStreamSelector } from "@/state/store-selector";
import { StoreSourceContext, type StoreSource } from "@/state/store-source";
import { stripLeakedSystemHarnessMessages } from "../../shared/system-message-guard.ts";
import { useReplySelection } from "@/lib/kept-reply-selection";
import { clearWritingLive, useWritingLive } from "@/lib/writing-live";
import { ChatMarkdown, CODE_BUBBLE_COLLAPSE_LINES } from "./ChatMarkdown";
import { countWords, LiveWritingPhases } from "./LiveWritingPhases";

/** What of a thread's in-flight text a reader sees: never a leaked harness line. */
export function liveReplyText(raw: string | undefined): string {
  return raw ? stripLeakedSystemHarnessMessages(raw, { writing: true }) : "";
}

// If the first rich block arrives after prose has painted, reveal its
// extra space without laying out the drawing at every intermediate width.
function useLiveBubbleOpening(thread: string | undefined | null, shown: boolean, wide: boolean) {
  const bubble = useRef<HTMLDivElement>(null);
  const previous = useRef<ResizeObserverSize | undefined>(undefined);
  useLayoutEffect(() => { previous.current = undefined; }, [thread, shown]);
  useLayoutEffect(() => {
    const node = bubble.current;
    if (!shown || !node || prefersReducedMotion() || typeof ResizeObserver === "undefined") return;
    if (!wide) {
      const observer = new ResizeObserver(([entry]) => { previous.current = entry?.borderBoxSize?.[0]; });
      observer.observe(node, { box: "border-box" });
      return () => observer.disconnect();
    }
    const from = previous.current;
    previous.current = undefined;
    if (!from || typeof node.animate !== "function") return;
    const extra = node.offsetWidth - from.inlineSize;
    if (extra <= 0) return;
    const animation = node.animate([
      { clipPath: `inset(0 ${extra}px 0 0 round 18px)`, maxHeight: `${from.blockSize}px`, overflow: "clip" },
      { clipPath: "inset(0 0px 0 0 round 18px)", maxHeight: `${node.offsetHeight}px`, overflow: "clip" },
    ], { duration: MOTION_MS.enter, easing: EASE.standard });
    return () => animation.cancel();
  }, [thread, shown, wide]);
  return bubble;
}

/** No store (a gallery, a test): the phases stay as declared. */
const idleSource: StoreSource<AppState, unknown> = {
  getState: () => ({ bots: [], groups: [] }) as unknown as AppState,
  subscribe: () => () => {},
  dispatch: () => {},
};

/** Whether this conversation is in a turn. Undefined when this window has no store, or the thread is not in it. */
function threadWorking(state: AppState, threadId: string): boolean | undefined {
  for (const bot of state.bots) {
    const task = bot.tasks?.find((candidate) => candidate.threadId === threadId);
    if (task) return Boolean(task.busy ?? (task.activity === "working" || task.activity === "waiting-on-you"));
    if (bot.threadId === threadId) return Boolean(bot.busy);
  }
  for (const group of state.groups) {
    if (group.threadId === threadId || group.tasks?.some((task) => task.threadId === threadId)) {
      return roomThreadWorking(group, threadId);
    }
  }
  return undefined;
}

function useThreadWorking(threadId: string | null | undefined): boolean | undefined {
  const source = useContext(StoreSourceContext) as StoreSource<AppState, unknown> | null;
  const working = useSourceSelector(source ?? idleSource, (state) => (source && threadId ? threadWorking(state, threadId) : undefined));
  return source ? working : undefined;
}

export function LiveReply({
  threadId,
  botId,
  mentionPeers,
  label,
  room = false,
  hidden = false,
  shownRef,
}: {
  /** the conversation whose in-flight text this draws */
  threadId: string | null | undefined;
  botId?: string;
  mentionPeers?: readonly MentionPeer[];
  /** a room's speaker, named above the bubble as its runs are */
  label?: string;
  /** a room's bubble measure (GroupView) */
  room?: boolean;
  /** on a call the words are spoken, not typed out */
  hidden?: boolean;
  /** set while live text is on screen: the settled reply then replaces it
   * without the pop-in a finished reply makes */
  shownRef?: MutableRefObject<boolean>;
}) {
  const botReplyClass = useBotReplyBubbleClass();
  const enabled = useStreamReplies();
  // this thread's text only: another bot's stream does not render it (#3624)
  const raw = useStreamSelector((stream) => (threadId ? stream.streaming[threadId] ?? "" : ""));
  const full = enabled && !hidden ? liveReplyText(raw) : "";
  // The store keeps the whole reply. What is drawn arrives in steady chunks,
  // and a reduced-motion reader, a hidden page, or a finished reply sees it all.
  const text = usePacedLiveText(threadId, full, !full || prefersReducedMotion());
  // #4437: every text is a bubble from its first word
  const visible = Boolean(text.trim());
  // a piece of writing the bot declared in phases keeps its phases in the
  // bubble, from the moment they are declared (the bot declares them before
  // its first word); any other reply is the plain bubble (D-20261209-004).
  // A turn whose end never reaches this window leaves those phases on an
  // empty bubble, clock still counting, until the next turn. The thread
  // leaving its turn is that end: the phases go with it.
  const declared = useWritingLive(threadId);
  const working = useThreadWorking(threadId);
  const writing = enabled && !hidden && working !== false ? declared : undefined;
  const shown = visible || writing !== undefined;
  useLayoutEffect(() => {
    if (threadId && working === false) clearWritingLive(threadId);
  }, [threadId, working]);
  useLayoutEffect(() => {
    if (shown && shownRef) shownRef.current = true;
  }, [shown, shownRef]);
  const blocks = useMemo(() => (visible ? splitLiveMarkdown(text) : []), [visible, text]);
  // Pacing can hide a fence already received. Give it its width before the
  // first displayed line wraps at the narrower prose measure (#10178).
  const wide = useMemo(() => visible && (prefersWideBubble(full) || startsTable(full)), [visible, full]);
  // Each block is its own Markdown here, one for the whole reply once settled:
  // the width a table or a chart gives the others is set on all of them at once (#10845).
  const readingWidth = useMemo(() => wide && (keepsReadingWidth(full) || startsTable(full)), [wide, full]);
  const bubble = useLiveBubbleOpening(threadId, shown, wide);
  const words = useMemo(() => (writing && visible ? countWords(text) : 0), [writing, visible, text]);
  const chatWidth = useChatWidth();
  const layout = useInterfaceLayout();
  // A room's bar always sits beside the line. A 1:1 bar sits beside it too,
  // unless the layout puts the last reply's bar underneath.
  const barBeside = room || layout.lastReplyBar !== "beneath";
  const liveWide = chatLiveWideClass(chatWidth, barBeside);
  const liveFit = chatLiveFitClass(chatWidth, barBeside);
  const roomFit = chatLiveRoomFitClass(chatWidth, barBeside);
  const replyRoot = useReplySelection(threadId, Boolean(raw));
  if (!shown) return null;
  return (
    <div ref={replyRoot} data-live-reply="" data-live-thread={threadId} className="flex w-full flex-col items-start">
      {label && <div className="mb-1 ps-1 text-[12px] font-medium text-ink-secondary">{label}</div>}
      <div
        ref={bubble}
        data-chat-bubble
        aria-busy="true"
        className={cn(
          // the settled bubble's type: nothing changes size when the reply is done (#10173)
          CHAT_BUBBLE_TEXT_CLASS, "rounded-[18px] text-ink", botReplyClass,
          room && !wide ? roomFit : wide ? liveWide : liveFit,
        )}
      >
        {writing && <LiveWritingPhases writing={writing} words={words} alone={!visible} />}
        {visible && (
          // the settled reply's spacing: a block's margins fold into the one
          // before it, and a new section takes twice the gap (.chat-md in styles.css)
          <div className={cn("min-w-0 [&>:not(:first-child)]:mt-2", readingWidth && "chat-wide")}>
            {blocks.map((block, index) => (
              // a block's index is its identity: finished blocks never change
              <ChatMarkdown key={index} text={block} botId={botId} mentionPeers={mentionPeers} pendingFileAccess={room} collapseCodeAfter={CODE_BUBBLE_COLLAPSE_LINES} streaming />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
