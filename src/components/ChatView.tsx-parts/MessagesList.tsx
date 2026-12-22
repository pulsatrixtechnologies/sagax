import { Fragment, memo, use, useEffect, useMemo, type RefObject } from "react";
import { CloudAgentsCard, cloudAgentAnchors, useThreadCloudAgents } from "../code/CloudAgentsCard";
import { type Bot, type InstanceInfo, type Message } from "@/state/store";
import { useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { equalRows, peerBots, peerGroups } from "@/state/view-slices";
import { useShowThreads } from "@/lib/thread-preferences";
import { isAppleMobileWebClient } from "@/lib/tool-activity-rows";
import { useAccessNoticePlaces } from "@/lib/access-notice";
import { repeatedFailureIds } from "../../../shared/failure-dedup";
import { groupTranscript, isHiddenStatusActivity, isTurnStoppedNotice, recentToolSteps } from "@/lib/activity-runs";
import { inputRequestsDrawnElsewhere } from "@/lib/pending-question";
import { pinnedJumpTarget, usePinnedHeld } from "@/lib/pinned-waiting";
import { collapseBotExchanges, startsNewStretch } from "@/lib/bot-exchange";
import { foldCollapsedEntry, voiceCallPlan } from "@/lib/voice-call-transcript";
import { withoutDeadThreadChips } from "@/lib/dead-thread-chips";
import { isTransientChatNotice } from "../../../shared/transient-notices";
import { routineRunRowOutOfChat, routineRunsCounted } from "../../../shared/routine-repeat";
import { routineRunWidgetRow, routineWidgetsAtRuns } from "@/lib/routine-result-stack";
import { BotConversationLine, conversationAnchors, splitLeadingConversations, visibleConversationRows } from "../BotConversations";
import { GotoGroupChip } from "../GotoGroupChip";
import { collapseGotoLines, gotoGroupFromConversations, gotoTargetOf, silentChatItem, unifiedGotoTargetOf } from "@/lib/goto-lines";
import { collapseMessagedLines } from "@/lib/messaged-line";
import { collapseAskLines } from "@/lib/ask-line";
import { collapseIncomingLines } from "@/lib/incoming-line";
import { NewMessagesDivider } from "../NewMessagesDivider";
import { unreadMessageIds } from "@/lib/unread-divider";
import type { EffectivePlace } from "@/lib/place";
import { localDay, type TranscriptLookups } from "@/lib/transcript-derivations";
import type { SeenFace } from "../SeenBy";
import { useChatRows, type ListedItem } from "./types";
import { DRAWN_TAIL_ROWS, TranscriptRow, TRANSCRIPT_ROW_ESTIMATE, transcriptRowKey } from "./MessagesListItem";
import { listedItemMessages, transcriptRowNeighbours } from "./transcript-row-neighbours";
import { transcriptRowKeys } from "@/lib/transcript-row-keys";
import { LiveTurnsContext } from "@/hooks/use-live-tool-ids";
import { foldsLiveTurn } from "@/lib/tool-liveness";
import { shownCwWidget } from "../cw/CwWidgetView";
import { turnEndIds } from "@/lib/turn-end";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { isOnboardingCard } from "../OptionCard";
import { SANDBOX_WAKE_NOTICE } from "../../../shared/sandbox-wake";
import { EAGER_TAIL_PANES, eagerTailStart, useFilledEagerTail } from "../VirtualRow";

export const MessagesList = memo(function MessagesList({
  messages,
  transcript,
  lookups,
  place,
  pinnedMessageId,
  editingId,
  lastBotTextId,
  emergingId,
  canRetryLast,
  engine,
  unreadDividerId,
  unreadDividerFading,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onRegenerate,
  onReply,
  seen,
  confidential = false,
  paneRef,
}: {
  messages: Message[];
  /** Active-branch messages, including ones outside the mounted window. */
  transcript: Message[];
  lookups: TranscriptLookups;
  /** Where this conversation works, for the place icon on screen and page tools. */
  place: EffectivePlace;
  pinnedMessageId?: string;
  editingId: string | null;
  lastBotTextId: string | undefined;
  emergingId?: string | null;
  canRetryLast: boolean;
  /** This bot's engine, for rendering setup help on a `setup` error. */
  engine: InstanceInfo | undefined;
  /** The New divider goes above the row holding this message. */
  unreadDividerId: string | null;
  unreadDividerFading: boolean;
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (id: string, text: string) => void;
  onRegenerate: () => void;
  onReply: (message: Message) => void;
  /** The bot's "Seen" caption, under the last message it consumed. */
  seen?: { messageId: string; faces: SeenFace[] } | null;
  /** A confidential thread: the cloud agent card says its run is not. */
  confidential?: boolean;
  /** The pane this list ends: the tail drawn in the first frame is measured
   * against it (useFilledEagerTail). An earlier topic above has none. */
  paneRef?: RefObject<HTMLElement | null>;
}) {
  "use memo";
  // Sagax's extras below (access cards, bot-to-bot exchange chips, who is
  // viewing) read slices of the store, so an unrelated dispatch (an unread
  // mark, a notice) leaves the list alone; the rows inside stay memoized on
  // ChatRows.
  const storeBots = useStoreSelector(peerBots, equalRows);
  const storeGroups = useStoreSelector(peerGroups, equalRows);
  const config = useStoreSelector((current) => current.config);
  // Date separators already refresh on the next store event after midnight.
  // Only those rows need a new reference time when the local date changes.
  const dateReference = useStoreSelector(Date.now, (previous, next) => localDay(previous) === localDay(next));
  // read when a chip is clicked, so a store event does not render the list
  const getState = useStoreGetter();
  const { botId, threadId, botName, hasMore, bots, focus, showToolCalls, locale, dispatch, botDmIds } = useChatRows();
  const showThreads = useShowThreads();
  const accessPlaces = useAccessNoticePlaces(messages, transcript, config?.viewer?.principalId ?? null);
  const appleMobileWeb = isAppleMobileWebClient();
  // #3681: an ask the pinned card over the box holds is drawn there only
  const held = usePinnedHeld();
  const selfColor = bots.find((candidate) => candidate.id === botId)?.color;
  const owners = useMemo(() => ({ bots: storeBots, groups: storeGroups }), [storeBots, storeGroups]);
  // Newest page version named in this transcript: mounted v1 cards refresh when v2 arrives.
  const latestPageVersionById = useMemo(() => {
    const map = new Map<string, number>();
    for (const message of messages) {
      const ref = message.pagePublish;
      if (!ref) continue;
      const current = map.get(ref.pageId);
      if (current === undefined || ref.version > current) map.set(ref.pageId, ref.version);
    }
    return map;
  }, [messages]);
  // Bot-to-bot lines become one chip per run first, so a tool fold never
  // swallows them. Person lines and replies to the person stay in the groups.
  // The locale refreshes the turn labels when the language changes.
  const liveTurns = use(LiveTurnsContext);
  const items = useMemo(() => {
    // The turn labels are catalog strings: read the locale here so a
    // language change derives them again (the React Compiler keys this
    // memo on what the callback reads).
    void locale;
    // The plan reads the whole transcript. A tail window still hides every
    // spoken line of a call that started above it.
    const plan = voiceCallPlan(transcript);
    const seenIds = new Set<string>();
    // A stop the person asked for leaves no row, stored ones included.
    // Nor does the "On your computer" line, so it never splits a bot exchange.
    // Threads off (the threads toggle): a thread receipt stays a plain
    // "Messaged <session>" step (ThreadChip), never a link, and a run of them
    // never folds into a "N conversations" group (collapseBotExchanges gets
    // showThreads false).
    // The same failure of this bot, repeated since it last answered, is
    // drawn once: the last one (shared/failure-dedup.ts).
    const repeats = repeatedFailureIds(messages, botId);
    // #3438: one card per request: a hand-off's question card and the parked
    // work's input request ask the same thing; the card is the one drawn
    const drawnElsewhere = inputRequestsDrawnElsewhere(transcript);
    // #4201: the first run a stored count names leaves with the count
    const counted = routineRunsCounted(transcript);
    const kept = withoutDeadThreadChips(messages, owners).filter((message) =>
      !repeats.has(message.id) && !drawnElsewhere.has(message.id) && (message.kind === "options" || !held.has(message.id)) && !isTurnStoppedNotice(message) && !isHiddenStatusActivity(message)
      // a failed routine run and a routine's access card pass as a banner
      // (TransientNotice), never a row (shared/transient-notices.ts)
      && !isTransientChatNotice(message) && !accessPlaces.get(message.id)?.resolved
      // #3990: a routine run's row that only says how it went (with
      // problems, works again, nothing to report), stored ones included,
      // stays in the routine's run log, never the chat
      && !routineRunRowOutOfChat(message, counted));
    // #4234: a routine run's widget is drawn at the run's row, never twice:
    // only when that row is shown and finds it in this same transcript
    const atRuns = routineWidgetsAtRuns(kept, transcript);
    const shown = atRuns.size ? kept.filter((message) => !atRuns.has(message.id)) : kept;
    const collapsed = collapseBotExchanges(shown, {
      selfBotId: botId,
      self: { id: botId, name: botName, color: selfColor },
      lookup: transcript,
    });
    const listed: ListedItem[] = [];
    const toolCard = showToolCalls && !appleMobileWeb ? recentToolSteps(transcript, liveTurns) : undefined;
    let pending: Message[] = [];
    const flush = () => {
      if (!pending.length) return;
      listed.push(...groupTranscript(pending, toolCard));
      pending = [];
    };
    for (const entry of collapsed) {
      for (const piece of foldCollapsedEntry(entry, plan, seenIds)) {
        if (piece.kind === "message") {
          pending.push(piece.message);
          continue;
        }
        flush();
        if (piece.kind === "card") {
          listed.push({ kind: "voiceCall", callId: piece.card.callId, messages: piece.card.messages });
        } else {
          listed.push(piece);
        }
      }
    }
    flush();
    // A run of "Messaged" chips of one turn is one centered line, Tool
    // calls hidden or not (#3270): the only trace of the send.
    const messaged = collapseMessagedLines(listed, botDmIds, (item) => silentChatItem(item, showToolCalls)) as ListedItem[];
    // The unified chat (threads off): a run of hand-offs to teammates is
    // one centered "Asking / Asked" line too (#3289), Tool calls hidden or
    // not, each teammate's answer folded into it.
    const asked = showThreads ? messaged : collapseAskLines(messaged, {
      selfBotId: botId, lookup: transcript, bots: storeBots, silent: (item) => silentChatItem(item, showToolCalls),
    }) as ListedItem[];
    // #3581: what came in from another bot or an AI client is one centered
    // "Asked by / Message from / Answer from" line too, never a quote. With
    // threads on, a received hand-off and a notice keep their links; a
    // stored copy of a request still folds.
    const incoming = collapseIncomingLines(asked, {
      selfBotId: botId,
      lookup: transcript,
      silent: (item) => silentChatItem(item, showToolCalls),
      ...(showThreads ? { copiesOnly: true } : {}),
    }) as ListedItem[];
    // Two or more "Go to conversation" lines in a row become one chip.
    const rows = collapseGotoLines(incoming, (item) => silentChatItem(item, showToolCalls),
      showThreads ? gotoTargetOf : unifiedGotoTargetOf) as ListedItem[];
    return joinReplyToolRun(rows, lastBotTextId, unreadDividerId);
  }, [messages, transcript, botId, botName, selfColor, locale, owners, showToolCalls, showThreads, botDmIds, storeBots, held, accessPlaces, appleMobileWeb, liveTurns, lastBotTextId, unreadDividerId]);
  const windowKey = messages.map((message) => message.id).join("\0");
  const windowIds = useMemo(() => new Set(windowKey ? windowKey.split("\0") : []), [windowKey]);
  const newestMessageId = messages.at(-1)?.id;
  let newestUserMessageId: string | undefined;
  for (let i = messages.length - 1; i >= 0 && !newestUserMessageId; i--) {
    if (messages[i]!.role === "user") newestUserMessageId = messages[i]!.id;
  }
  // A search hit inside a folded run has to open it: the fold keeps the
  // row out of the DOM, and there is nothing for the scroll to land on.
  const focusedId = focus && !focus.consumed ? focus.messageId : null;
  // #3681: "See in the conversation" on an ask the pinned card holds lands
  // where the bot asked, since the ask has no row while it waits
  useEffect(() => {
    if (!focusedId || !held.has(focusedId)) return;
    if (transcript.some((message) => message.id === focusedId && message.kind === "options")) return;
    const target = pinnedJumpTarget(transcript, focusedId, held);
    if (target !== focusedId) dispatch({ type: "focusMessage", threadId, messageId: target });
  }, [focusedId, held, transcript, threadId, dispatch]);
  // #4234: "See in the conversation" on a routine run's form lands on the
  // run's row, where the form is drawn
  useEffect(() => {
    if (!focusedId) return;
    const run = transcript.find((message) => message.kind === "routine.run" && message.routineRun?.widgetId === focusedId);
    if (run && routineRunWidgetRow(transcript, run)) dispatch({ type: "focusMessage", threadId, messageId: run.id });
  }, [focusedId, transcript, threadId, dispatch]);
  const unreadIds = useMemo(() => unreadMessageIds(messages, unreadDividerId), [messages, unreadDividerId]);
  // The New divider goes above the first item holding an unread message.
  const dividerIndex = useMemo(() => unreadIds
    ? items.findIndex((item) => listedItemMessages(item).some((row) => unreadIds.has(row.id)))
    : -1, [items, unreadIds]);
  // Virtualized rows (#2755): the tail that fills the pane and a half draws
  // in the first frame of a switch: counted from remembered and estimated
  // heights first, then measured and widened before that frame is painted
  // (#8325: an item that draws nothing counted as a row). The rows above
  // draw as the reader scrolls toward them, and drop again far away.
  const estimatedFrom = eagerTailStart(items.map(transcriptRowKey), (typeof window === "undefined" ? 900 : window.innerHeight) * EAGER_TAIL_PANES, TRANSCRIPT_ROW_ESTIMATE);
  const eagerFrom = useFilledEagerTail(threadId, items.length, estimatedFrom, paneRef);
  const divider = useMemo(() => <NewMessagesDivider fading={unreadDividerFading} />, [unreadDividerFading]);
  const neighbours = useMemo(() => transcriptRowNeighbours(items, windowIds, showToolCalls, botId), [items, windowIds, showToolCalls, botId]);
  // A send keeps one row from its optimistic stand-in to the server's copy (lib/transcript-row-keys).
  const rowKeys = useMemo(() => transcriptRowKeys(items.flatMap(listedItemMessages)), [items]);
  // "Cloud agents (N)" under the row that launched them (code/CloudAgentsCard.tsx).
  const cloudAgents = useThreadCloudAgents(botId, threadId);
  const cloudAnchors = useMemo(
    () => cloudAgentAnchors(items.map((item) => listedItemMessages(item)[0]?.at ?? 0), cloudAgents),
    [items, cloudAgents],
  );
  // A bot-to-bot conversation named on this bot (either end) is a quiet
  // line at its place in time, in the main chat only, unless the transcript
  // already holds its line (the origin's "Go to conversation" receipt).
  const selfBot = storeBots.find((candidate) => candidate.id === botId);
  const conversationRows = useMemo(() => {
    const visible = visibleConversationRows(selfBot, threadId, transcript);
    // The rows older than the first line fold behind "Earlier topics".
    return splitLeadingConversations(visible, messages[0]?.at, hasMore).inline;
  }, [selfBot, threadId, transcript, messages, hasMore]);
  // #9862: the message that closes each settled bot run marks its row's time.
  const turnEnds = useMemo(() => turnEndIds(transcript, liveTurns), [transcript, liveTurns]);
  // #9862: a layout that keeps the last reply's bar in sight (Claude's) already
  // shows that run's latest message time on its own bar; the row's end time
  // yields to it instead of adding a second one under the turn.
  const layout = useInterfaceLayout();
  const beneathText = useMemo(
    () => (lastBotTextId === undefined ? undefined : transcript.find((message) => message.id === lastBotTextId)),
    [transcript, lastBotTextId],
  );
  const conversationAt = useMemo(
    () => conversationAnchors(conversationRows, items.map((item) => listedItemMessages(item)[0]?.at ?? 0), hasMore),
    [conversationRows, items, hasMore],
  );
  const conversationLines = (rows: readonly NonNullable<Bot["botConversations"]>[number][] | undefined) => {
    if (!selfBot || !rows?.length) return null;
    const group = gotoGroupFromConversations(rows, selfBot);
    if (group) {
      return (
        <GotoGroupChip
          group={group}
          bots={storeBots}
          groups={storeGroups}
          onSelect={() => false}
        />
      );
    }
    return rows.map((row) => (
      <BotConversationLine key={`conversation:${row.threadId}`} self={selfBot} row={row} bots={storeBots} />
    ));
  };
  return (
    <>
      {items.map((item, i) => {
        const rowMessages = listedItemMessages(item);
        const message = item.kind === "message" ? item.message : undefined;
        const id = message?.id;
        const group = cloudAnchors.get(i);
        const focusHere = focusedId !== null && rowMessages.some((row) => row.id === focusedId) ? focusedId : null;
        const pinnedHere = pinnedMessageId !== undefined && rowMessages.some((row) => row.id === pinnedMessageId);
        // These cards describe the rest of a call or the first-run sequence.
        const needsTranscript = message && (message.kind === "call"
          || (message.kind === "options" && isOnboardingCard(message))
          || (message.kind === "activity" && message.tool?.name === SANDBOX_WAKE_NOTICE && !message.tool.sandboxWake));
        return (
          <Fragment key={`row:${item.kind}:${(rowMessages[0] && rowKeys.get(rowMessages[0].id)) ?? rowMessages[0]?.id ?? i}`}>
            {conversationLines(conversationAt.before.get(i))}
            <TranscriptRow
              {...neighbours[i]!}
              dateReference={neighbours[i]!.dayAt === undefined ? undefined : dateReference}
              item={item}
              accessPlace={id ? accessPlaces.get(id) : undefined}
              pinnedHistory={id !== undefined && held.has(id)}
              drawnTail={i >= items.length - DRAWN_TAIL_ROWS}
              eager={i >= eagerFrom || i === dividerIndex || focusHere !== null}
              focusedId={focusHere}
              divider={i === dividerIndex ? divider : null}
              place={place}
              showToolCalls={showToolCalls}
              bots={bots}
              storeGroups={storeGroups}
              botId={botId}
              threadId={threadId}
              botName={botName}
              hasMore={hasMore}
              engine={engine}
              versions={message && lookups.editVersions(message)}
              replyTargets={rowMessages.some((row) => row.replyToId) ? rowMessages.map(lookups.replyTarget) : undefined}
              onRetry={id !== undefined && id === lookups.retryableId && canRetryLast ? onRegenerate : undefined}
              pinnedMessageId={pinnedHere ? pinnedMessageId : undefined}
              editing={id !== undefined && id === editingId}
              emerging={id !== undefined && id === emergingId}
              regenerate={id !== undefined && id === lastBotTextId ? onRegenerate : undefined}
              eagerAttachments={id !== undefined && (id === newestMessageId || id === newestUserMessageId)}
              transcript={needsTranscript ? transcript : undefined}
              onStartEdit={onStartEdit}
              onCancelEdit={onCancelEdit}
              onSubmitEdit={onSubmitEdit}
              onReply={onReply}
              seenFaces={seen?.messageId === id ? seen?.faces : undefined}
              config={message?.kind === "access" || message?.kind === "digest" ? config : undefined}
              appleMobileWeb={appleMobileWeb}
              showThreads={showThreads}
              getState={getState}
              dispatch={dispatch}
              latestPageVersion={message?.pagePublish && latestPageVersionById.get(message.pagePublish.pageId)}
              routineWidget={message?.kind === "routine.run" ? routineRunWidgetRow(transcript, message) : undefined}
              liveRun={item.kind === "run" && !item.closed && foldsLiveTurn(item.messages, liveTurns)}
              turnEnd={(() => {
                const end = rowMessages.find((row) => turnEnds.has(row.id));
                if (!end) return undefined;
                const covered = layout.lastReplyBar === "beneath" && beneathText !== undefined &&
                  beneathText.id !== end.id && beneathText.turnId !== undefined && beneathText.turnId === end.turnId;
                return covered ? undefined : end;
              })()}
              locale={locale}
            />
            {group && <div className="flex justify-start"><CloudAgentsCard records={group} botId={botId} confidential={confidential} /></div>}
          </Fragment>
        );
      })}
      {conversationLines(conversationAt.after)}
    </>
  );
});

/** Keep a stretch in its place unless it directly precedes the final reply.
 * The list owns both ids so jumps and unread dividers see the same messages. */
function joinReplyToolRun(items: ListedItem[], lastBotTextId?: string, unreadDividerId?: string | null): ListedItem[] {
  const rows: ListedItem[] = [];
  for (const item of items) {
    const run = rows.at(-1);
    if (item.kind === "message" && run?.kind === "run" && run.toolCard && canJoinToolRun(run, item.message, lastBotTextId, unreadDividerId)) {
      rows[rows.length - 1] = { ...item, toolRun: run };
    } else rows.push(item);
  }
  return rows;
}

function canJoinToolRun(run: Extract<ListedItem, { kind: "run" }>, message: Message, lastBotTextId?: string, unreadDividerId?: string | null): boolean {
  if (message.role !== "bot" || message.kind !== "text" || message.id === unreadDividerId) return false;
  if (!message.turnTerminal && message.id !== lastBotTextId) return false;
  const last = run.messages.at(-1)!;
  if (last.turnId !== message.turnId || startsNewStretch(last.at, message.at)) return false;
  if (message.parallelTask || message.relayVia || message.from?.botId !== last.from?.botId) return false;
  return !run.messages.some((step) => shownCwWidget(step.tool));
}
