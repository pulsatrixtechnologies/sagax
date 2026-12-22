import { StepBoundary, stepFallbackText, stepIdOf } from "../MessageBoundary";
import { RunEndTime } from "./RunEndTime";
import { memo, useContext, use, type ReactNode } from "react";
import { ChatBusyContext } from "@/components/MessageActions";
import { LiveToolsContext, LiveTurnsContext } from "@/hooks/use-live-tool-ids";
import { foldsLiveTurn } from "@/lib/tool-liveness";
import { openBot, openThread, type Action, type Bot, type ConfigStatus, type Group, type InstanceInfo, type Message } from "@/state/store";
import { isCancelledTranscriptRow } from "../../../shared/client-cancel";
import { isPureLeakedSystemHarnessMessage } from "../../../shared/system-message-guard.ts";
import { failedTurnCause, isAccountHoldFailure, isEngineLimitFailure, isPreSendRefusal } from "@/lib/failed-turn";
import { peerLine, peerRelay, peerRequest } from "@/lib/peer-message";
import { exchangeJumpStays, type ExchangeRun } from "@/lib/bot-exchange";
import { VoiceCallCard } from "../VoiceCallCard";
import { BotExchangeChip, TranscriptDate } from "../BotExchangeChip";
import { GotoGroupChip } from "../GotoGroupChip";
import { MessagedLine } from "../MessagedLine";
import { AskLine } from "../AskLine";
import { TeamNoteLine } from "../TeamNoteLine";
import { QuietModeLine } from "../QuietModeLine";
import { PeerOutcomeLine } from "../PeerOutcomeLine";
import { isPeerOutcomeLine } from "@/lib/peer-outcome-line";
import type { GotoTarget } from "@/lib/goto-lines";
import { StatusActivityRow } from "@/components/StatusActivityRow";
import { CancelledTurnRow } from "../CancelledTurnRow";
import { ActivityRun } from "../ActivityRun";
import { CwActivityWidgets, CwWidgetView, shownCwWidget } from "../cw/CwWidgetView";
import { OwnerSettled, OwnerWait } from "../OwnerWait";
import { PagePublishCard } from "../PublishedPages";
import { SagaxArtifactChatCard } from "../artifacts/SagaxArtifactChatCard";
import { OutboundCard } from "../OutboundCard";
import { ListeningRowLine } from "../ListeningCard";
import type { AccessNoticePlace } from "@/lib/access-notice";
import { AccessNoticeRow } from "../AccessCard";
import { SecretRequestCard } from "../SecretRequestCard";
import { SignInRequestCard } from "../SignInRequestCard";
import { GithubConnectCard } from "../GithubConnectCard";
import { pendingApprovals } from "../PendingApproval";
import { optionsCardRow } from "../OptionsCardRow";
import { BriefItemsFeedback } from "../WakeFeedback";
import { MessageBoundary, UnknownMessageCard, isUnknownMessageKind } from "../MessageBoundary";
import { isCodeChangeWidget } from "../../../shared/widget-code-change";
import { isQuizWidget } from "../../../shared/widget-quiz";
import { isComparisonWidget } from "../../../shared/widget-comparison";
import { ReplyMemoryRefs } from "../widget/MemoryLeanRefs";
import { WidgetSuggestions } from "../widget/WidgetSuggestions";
import { isSuggestionsWidget } from "../../../shared/widget-suggestions";
import { WidgetMessage } from "../widget/WidgetMessage";
import { AppMessage } from "../AppMessage";
import { ConversationRoutineToggle } from "../RoutineToggleLine";
import { CallRecordRow } from "../CallRecordRow";
import { DataResultChip } from "../DataResultChip";
import { ParallelTaskCard, wholeStepTitle } from "../ParallelTaskCard";
import { RelayProvenance, RelayViaLabel } from "../RelayViaLabel";
import { IncomingLine } from "../HandoffRow";
import { StepRow } from "../StepRow";
import { BotAvatar } from "../Avatar";
import { reportBrief } from "../../../shared/routine-result";
import type { MausColor } from "@/lib/mascot";
import { CompactionChip, DigestChip } from "../DigestChip";
import { ScreenFrame } from "../ScreenFrame";
import { VideoPlayerWidget } from "../video/VideoPlayerWidget";
import { showToolCallsEnabled } from "@/lib/feature-flags";
import { activityRowShown } from "@/lib/tool-activity-rows";
import { isStatusActivity, isTurnStoppedNotice } from "@/lib/activity-runs";
import { isFailedTeammateStep } from "@/lib/step-label";
import { botNames } from "../ToolActivity";
import { SeenByRow, type SeenFace } from "../SeenBy";
import { formatTime } from "@/state/store";
import type { EffectivePlace } from "@/lib/place";
import type { Dispatch } from "react";
import type { AppState } from "@/state/store";
import { ActivityChip, AttentionRow, RoutineRunRow, WaitingHistoryLine } from "./chips";
import { usePinnedHeld } from "@/lib/pinned-waiting";
import { cn } from "@/lib/cn";
import { useBotReplyBubbleClass } from "@/lib/bot-reply-bubbles";
import { useChatBubbleWidthClasses } from "@/lib/chat-bubble-width";
import { Bubble } from "./Bubble";
import { FailedTurnRow } from "./ErrorRows";
import type { ChatToolRun, ListedItem } from "./types";
import { VirtualRow } from "../VirtualRow";

import { listedItemMessages } from "./transcript-row-neighbours";
import { shallowEqual } from "@/state/store-selector";
import { equalRows } from "@/state/view-slices";

/** A transcript row's height before it was ever drawn (VirtualRow). */
export const TRANSCRIPT_ROW_ESTIMATE = 160;

/** The key a transcript row is virtualized (and remembered) by. */
export function transcriptRowKey(item: ListedItem): string {
  return `${item.kind}:${listedItemMessages(item)[0]?.id ?? (item.kind === "voiceCall" ? item.callId : "")}`;
}

export const DRAWN_TAIL_ROWS = 3;

function MessagesListItem({
  item,
  accessPlace,
  dayAt,
  dateReference,
  adjacentRelay,
  teamNotes,
  drawnTail,
  focusedId,
  divider,
  place,
  showToolCalls,
  bots,
  storeGroups,
  botId,
  threadId,
  botName,
  hasMore,
  engine,
  versions,
  replyTargets,
  onRetry,
  pinnedMessageId,
  editing,
  emerging,
  regenerate,
  eagerAttachments,
  transcript,
  onStartEdit,
  onCancelEdit,
  onSubmitEdit,
  onReply,
  seenFaces,
  config,
  appleMobileWeb,
  showThreads,
  getState,
  dispatch,
  latestPageVersion,
  routineWidget,
  liveRun,
  turnEnd,
  locale,
  pinnedHistory,
  eager: eagerAsked,
}: {
  /** Draws its content at once: the visible tail, the focused and the
   * unread rows. The others wait until the scroller brings them near. */
  eager: boolean;
  item: ListedItem;
  accessPlace?: AccessNoticePlace;
  dayAt: number | undefined;
  dateReference: number | undefined;
  adjacentRelay: boolean;
  teamNotes: number | undefined;
  drawnTail: boolean;
  focusedId: string | null;
  divider: ReactNode;
  place: EffectivePlace;
  showToolCalls: boolean;
  bots: readonly Bot[];
  storeGroups: readonly Group[];
  botId: string;
  threadId: string;
  botName: string;
  hasMore: boolean;
  engine: InstanceInfo | undefined;
  versions: readonly Message[] | undefined;
  replyTargets: readonly (Message | undefined)[] | undefined;
  onRetry?: () => void;
  pinnedMessageId?: string;
  pinnedHistory?: boolean;
  editing: boolean;
  emerging: boolean;
  regenerate?: () => void;
  eagerAttachments: boolean;
  transcript?: Message[];
  onStartEdit: (id: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (id: string, text: string) => void;
  onReply: (message: Message) => void;
  seenFaces?: SeenFace[];
  config: ConfigStatus | null | undefined;
  appleMobileWeb: boolean;
  showThreads: boolean;
  getState: () => AppState;
  dispatch: Dispatch<Action>;
  latestPageVersion?: number;
  routineWidget?: Message;
  liveRun: boolean;
  /** #9862: the message that closes a settled bot run, when this row holds
   * it. A bubble keeps its own bar's time (the bar stays in sight on it); a
   * row without a bar (a folded step, a card) draws the run's end time
   * under itself, registered like its neighbours. */
  turnEnd?: Message;
  locale: string;
}): ReactNode {
  // Some row labels read the active catalog directly.
  void locale;
  const rowKey = transcriptRowKey(item);
  const rowClass = drawnTail || focusedId !== null ? "contents" : "transcript-row";
  // The drawn tail always holds its content: a row without a box cannot be
  // virtualized (see VirtualRow, #3122).
  const eager = eagerAsked || rowClass === "contents";
  if (item.kind === "gotoGroup") {
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <div className="contents" data-mid={item.messages.find((message) => message.id === focusedId)?.id ?? item.messages[0]?.id}>
          <GotoGroupChip
            group={item}
            bots={bots}
            groups={storeGroups}
            focusedId={focusedId}
            onSelect={(target: GotoTarget) => {
              if (target.kind === "thread") {
                return openThread(dispatch, target.message.threadRef!, getState(), showThreads);
              }
              if (target.kind !== "exchange") return false;
              // Same rule as the lone line: another bot would leave this 1:1.
              if (!exchangeJumpStays(target.run.party.id, botId)) return false;
              const bot = bots.find((candidate) => candidate.id === target.run.party.id);
              if (!bot) return false;
              // the other bot opens where its row would (its one conversation)
              openBot(dispatch, bot, showThreads, { landing: false });
              return true;
            }}
          />
        </div>
      </VirtualRow>
    );
  }
  if (item.kind === "messagedLine") {
    const self = bots.find((candidate) => candidate.id === botId);
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <MessagedLine line={item} self={self} bots={bots} groups={storeGroups} />
      </VirtualRow>
    );
  }
  if (item.kind === "askLine") {
    const self = bots.find((candidate) => candidate.id === botId);
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <AskLine asks={item.asks} self={self} bots={bots} mid={item.messages[0]?.id} />
      </VirtualRow>
    );
  }
  if (item.kind === "incomingLine") {
    const self = bots.find((candidate) => candidate.id === botId);
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <IncomingLine line={item} self={self} bots={bots} mid={item.messages[0]?.id} />
      </VirtualRow>
    );
  }
  if (item.kind === "exchange") {
    return (
      <VirtualRow key={item.run.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <BotExchangeChip
          run={item.run}
          bots={bots}
          forceOpen={item.run.messages.some((message) => message.id === focusedId)}
          onGo={() => {
            // Another bot would leave this 1:1. False keeps the sheet.
            if (!exchangeJumpStays(item.run.party.id, botId)) return false;
            const target = bots.find((candidate) => candidate.id === item.run.party.id);
            if (!target) return false;
            // the other bot opens where its row would (its one conversation)
            openBot(dispatch, target, showThreads, { landing: false });
            return true;
          }}
        />
      </VirtualRow>
    );
  }
  if (item.kind === "voiceCall") {
    const hit = item.messages.find((message) => message.id === focusedId);
    return (
      <VirtualRow key={`voice:${item.callId}`} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <div className="contents" data-mid={hit?.id ?? item.messages[0]?.id}>
          <VoiceCallCard
            threadId={threadId}
            botName={botName}
            callId={item.callId}
            messages={item.messages}
            forceOpen={Boolean(hit)}
          />
        </div>
      </VirtualRow>
    );
  }
  if (item.kind === "run") {
    const hasWidget = item.messages.some((step) => shownCwWidget(step.tool));
    // Tool calls off: the steps go, a turn's narration stays folded. A
    // failed hand-off to a teammate stays: it is why no answer came.
    const shown = showToolCalls ? item.messages : item.messages.filter((step) => step.kind !== "activity" || isFailedTeammateStep(step));
    // Hidden steps still carry the divider: the reply under them is new.
    if (!shown.length && !hasWidget) return divider && <div key={item.id} className="contents">{divider}</div>;
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <CwActivityWidgets messages={item.messages} threadId={threadId} botId={botId} />
        {shown.length > 0 && (
          <StepBoundary stepId={item.id} fallbackText={stepFallbackText(shown[0])}>
            <ChatActivityRun item={item} messages={shown} liveRun={liveRun} place={place} focusedId={focusedId} nameOf={botNames(bots)}
              renderMessage={(message) => (
                <div className="contents" data-mid={message.id}>
                  <Bubble
                    message={message}
                    editing={false}
                    pinned={message.id === pinnedMessageId}
                    onStartEdit={onStartEdit}
                    onCancelEdit={onCancelEdit}
                    onSubmitEdit={onSubmitEdit}
                    replyTarget={replyTargets?.[item.messages.indexOf(message)]}
                    onReply={onReply}
                  />
                </div>
              )}
            />
          </StepBoundary>
        )}
        {/* #9862: a turn that ends on a step wears its end time under the row */}
        {turnEnd && item.messages.includes(turnEnd) && <RunEndTime at={turnEnd.at} />}
      </VirtualRow>
    );
  }
  if (item.kind === "files") {
    const message = item.messages[0]!;
    return (
      <VirtualRow key={item.id} rowKey={rowKey} eager={eager} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
        {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
        {divider}
        <div className="contents" data-mid={message.id}>
          <Bubble
            message={message}
            fileGroup={item.messages}
            editing={false}
            pinned={message.id === pinnedMessageId}
            onStartEdit={onStartEdit}
            onCancelEdit={onCancelEdit}
            onSubmitEdit={onSubmitEdit}
            onReply={onReply}
          />
        </div>
      </VirtualRow>
    );
  }
  const m = item.message;
  /** A reply that folds into one step row, or null for one drawn whole. */
  const foldedReply = (message: Message): { kind: string; label: string; icon?: ReactNode; failed?: boolean } | null => {
    const task = message.parallelTask;
    // a task that failed says it in the danger ink, as a failed step does
    if (task?.role === "result") return message.replyToId ? null : { kind: "task", label: task.title, ...(task.state === "failed" ? { failed: true } : {}) };
    const relay = peerRelay(message, botId);
    if (!relay) return null;
    if (!adjacentRelay) return null;
    const author = bots.find((bot) => bot.id === relay.botId) ?? bots.find((bot) => bot.name === relay.name);
    return {
      kind: "teammate",
      label: author?.name ?? relay.name,
      icon: <BotAvatar bot={author ?? { name: relay.name, color: "blue" as MausColor }} state="happy" size={14} animated={false} />,
    };
  };
  const row = (() => {
    if (pinnedHistory && m.card) {
      const text = m.card.title || m.card.questionRequest?.questions[0]?.question || m.card.subtitle || m.card.tool;
      return <WaitingHistoryLine text={text} />;
    }
    // A client abort is a stop, not a failure. Legacy rows still store
    // the provider's sentence or an error row; both read as this line.
    if (isCancelledTranscriptRow(m)) {
      return (
        <CancelledTurnRow
          onRetry={onRetry}
        />
      );
    }
    if (m.state === "waiting-on-owner") {
      // #2042: the member who started this turn can Cancel while an
      // admin still holds the card. Same interrupt path as Stop.
      return (
        <OwnerWait
          ownerName={m.ownerName ?? ""}
          onCancel={() => dispatch({ type: "interrupt", botId, threadId })}
        />
      );
    }
    if (m.state === "owner-settled") return <OwnerSettled message={m} />;
    // #2109: connect_github's sign-in card (code, Copy code, Open link)
    if (m.githubConnect && m.role === "bot" && m.kind === "text") {
      return <MessageBoundary fallbackText={m.text ?? ""}><GithubConnectCard card={m.githubConnect} /></MessageBoundary>;
    }
    // #4238: what a teammate's request left for the person: one line, the
    // cards are in the pinned zone
    if (isPeerOutcomeLine(m) && m.peerOutcome) {
      return <MessageBoundary fallbackText={m.text ?? ""}><PeerOutcomeLine outcome={m.peerOutcome} botId={m.threadRef?.botId ?? botId} bots={bots} mid={m.id} /></MessageBoundary>;
    }
    // #3480: the bot's quiet mode went off: one quiet line that opens the runs
    if (m.quietSummary && m.role === "bot" && m.kind === "text") {
      return <MessageBoundary fallbackText={m.text ?? ""}><QuietModeLine kept={m.quietSummary} botId={m.from?.botId ?? botId} /></MessageBoundary>;
    }
    // #3462: the person wrote to a team bot in a step's chat: one quiet line,
    // a burst that still meets the next row folds into it
    if (m.teamNote) {
      return teamNotes === undefined ? null : <TeamNoteLine note={m.teamNote} count={teamNotes} orchestratorId={botId} bots={bots} mid={m.id} />;
    }
    // 2026-11-05: what a bot's turn elsewhere left for the person (src/components/AttentionCard.tsx)
    if (m.attention && m.role === "bot" && m.kind === "text") {
      return <MessageBoundary fallbackText={m.text ?? ""}><AttentionRow message={m} threadId={threadId} botId={botId} /></MessageBoundary>;
    }
    // a bot's page proposal: its approval card (src/components/PublishedPages.tsx)
    if (m.pagePublish && m.role === "bot") {
      return (
        <MessageBoundary fallbackText={m.text ?? ""}>
          <PagePublishCard
            message={m}
            threadLatestVersion={latestPageVersion}
          />
        </MessageBoundary>
      );
    }
    // a saved artifact's chat card (save_artifact / update_artifact, #5462)
    if (m.artifactCard && m.role === "bot") {
      return (
        <MessageBoundary fallbackText={m.text ?? ""}>
          <SagaxArtifactChatCard message={m} botId={botId} />
        </MessageBoundary>
      );
    }
    // #4100: a listening session's one row: nothing while it is live (the
    // floating card says it), then its settled line
    if (m.listening && m.role === "bot") {
      if (m.listening.state === "listening") return null;
      return <MessageBoundary fallbackText={m.text ?? ""}><ListeningRowLine message={m} /></MessageBoundary>;
    }
    // a phone call or a purchase on its card (src/components/OutboundCard.tsx)
    if (m.outbound && m.role === "bot") {
      return <MessageBoundary fallbackText={m.text ?? ""}><OutboundCard message={m} /></MessageBoundary>;
    }
    // a widget row whose tree never arrived still reads as its text
    switch (m.kind === "widget" && !m.widget ? "text" : (m.widget?.routineScheduleId || isSuggestionsWidget(m.widget?.root) || isCodeChangeWidget(m.widget?.root) || isComparisonWidget(m.widget?.root) || isQuizWidget(m.widget?.root)) ? "widget" : m.kind) {
      case "access":
        // #3656: a row of the history, tied to the message that got no answer
        return accessPlace ? (
          <AccessNoticeRow
            message={m}
            place={accessPlace}
            viewer={{ principalId: config?.viewer?.principalId ?? null, admin: config?.viewer?.role === "admin" || config?.viewer?.role === "owner" }}
            onSignIn={() => dispatch({ type: "toggleAppSettings", open: true, section: "providers" })}
          />
        ) : null;
      case "secret":
      case "productKey":
        return m.secret ? <SecretRequestCard botId={botId} threadId={threadId} message={m} /> : null;
      case "signin":
        return m.signIn ? <SignInRequestCard botId={botId} botName={botName} threadId={threadId} message={m} /> : null;
      case "options": {
        const approvalBot = m.card?.approvalOrigin
          ? bots.find((candidate) => candidate.id === m.from?.botId)
          : bots.find((candidate) => candidate.id === botId) ?? { id: botId, name: botName };
        const row = optionsCardRow({ message: m, transcript: transcript ?? [], botId, botName, threadId, approvalBot });
        return row && m.relayVia ? <><RelayProvenance message={m} bots={bots} self={bots.find((candidate) => candidate.id === botId)} />{row}</> : row;
      }
      case "widget":
        // bot-authored and persisted: one that throws while drawing falls back to its text
        return <MessageBoundary fallbackText={m.text ?? ""}><WidgetMessage botId={botId} threadId={threadId} message={m} /></MessageBoundary>;
      case "app":
        // a bot-authored live HTML surface, drawn in the sandboxed app frame
        return <MessageBoundary fallbackText={m.text ?? ""}><AppMessage message={m} botId={botId} threadId={threadId} /></MessageBoundary>;
      case "routine.run":
        // #4234: its widget, from the transcript the list hid it from
        return <RunRowWithHeldWidget message={m} botId={botId} threadId={threadId} widget={routineWidget} />;
      case "routines":
        return <ConversationRoutineToggle message={m} />;
      case "call":
        // a finished Live call's record; its spoken lines stay inline
        return m.call ? <BusyCallRecordRow message={m} transcript={transcript ?? []} botName={botName} hasMore={hasMore} /> : null;
      case "activity": {
        // a Data receipt first: its title is a person's words, never a status or error marker
        if (m.dataResult) return <DataResultChip message={m} />;
        if (isStatusActivity(m)) return <BusyStatusActivityRow message={m} transcript={transcript} />;
        // a failed turn is an error, not a tool run — render it as one.
        // bot⇄bot comm chips and opened-thread chips stay because they
        // link to another conversation.
        // plain tool runs stay out unless Settings → Tool calls is on.
        if (isTurnStoppedNotice(m)) return null;
        if (m.tool && failedTurnCause(m.tool.name) !== null) {
          // Limit/credit: the conversation's one limit line says it, and the turn moves
          // to a model the plan includes on its own (D-20261130-040). Nothing in the chat,
          // before the reset or after it; a room's chip reads the same row and says no
          // more than this does.
          if (isEngineLimitFailure(m.tool)) return null;
          // #2013: refused before any prompt went out: the composer says it
          if (isPreSendRefusal(m.tool)) return null;
          // [M-20261207-077] a refused account is gray in the selector
          if (isAccountHoldFailure(m.tool)) return null;
          return (
            <FailedTurnRow
              tool={m.tool}
              engine={engine}
              botId={botId}
              threadId={threadId}
              onRetry={onRetry}
            />
          );
        }
        if (m.parallelTask?.role === "card") return <ParallelTaskCard message={m} botId={botId} />;
        if (shownCwWidget(m.tool)) {
          return (
            <>
              <CwWidgetView widget={m.tool!.widget!} brand={m.tool!.product} threadId={threadId} botId={botId} />
              {showToolCalls ? <ActivityChip message={m} place={place} askedBy={item.kind === "message" ? item.askedBy : undefined} /> : null}
            </>
          );
        }
        // Tool calls (the details toggle) off: a plain step goes, and
        // so does a bot-to-bot comm chip — verbose detail, not the
        // clean chat (2026-10-22). A thread receipt (ThreadChip, on
        // the threads toggle), a Data receipt and an input request stay.
        // A comm chip stays on Apple mobile web (the only trace there a
        // teammate was consulted) and whenever the send failed.
        // One rule for every transcript (activityRowShown, #4171).
        if (!activityRowShown(m, showToolCalls, appleMobileWeb)) return null;
        return <ActivityChip message={m} place={place} askedBy={item.kind === "message" ? item.askedBy : undefined} />;
      }
      case "digest":
        // the summary of the turn's tool chips: shown under the same
        // server setting. iPhone/iPad hide the chips, not this receipt.
        return showToolCallsEnabled(config) ? <DigestChip message={m} /> : null;
      case "compaction":
        // Sagax's own folds are invisible (older threads still hold
        // them as rows); only a fold the person asked for shows.
        return m.compaction?.by === "harness" ? null : <CompactionChip message={m} />;
      case "screen":
        // views on request only (shared/requested-views.ts)
        return m.requested ? <ScreenFrame threadId={threadId} message={m} /> : null;
      case "video":
        return m.video && m.requested ? (
          <div className="flex justify-start">
            <VideoPlayerWidget
              video={m.video}
              onRequestRefresh={(text) => dispatch({ type: "send", botId, threadId, text })}
            />
          </div>
        ) : null;
      default: {
        if (isUnknownMessageKind(m.kind)) return <UnknownMessageCard text={m.text} />;
        const peer = peerLine(m) ?? peerRequest(m, botId);
        const user = m.role === "user" && !peer;
        if (!user && isPureLeakedSystemHarnessMessage(m.text) && !m.attachments?.length) {
          return null;
        }
        // #2915: a routine's or a wake's turn that left nothing to copy: its
        // label says why (a teammate's or an AI client's is its names line)
        if (!user && m.relayVia && m.relayTrace) return <RelayViaLabel message={m} />;
        // #3581: a reply the bot's own work brought back is a step row that
        // unfolds to the whole reply: the answer of a task the bot opened
        // itself, and each of two or more teammates' replies relayed for one
        // request. An answer to the person's own message stays whole.
        const folded = foldedReply(m);
        if (folded) {
          return (
            <div className={wholeStepTitle("label")} data-step-whole="label">
              <StepRow
                testId="folded-reply"
                data={{ "data-folded-reply": folded.kind }}
                label={folded.label}
                target={reportBrief(m.text, "start") || undefined}
                icon={folded.icon}
                phase={folded.failed ? "failed" : "done"}
                wide
              >
                {() => (
                  <Bubble
                    message={m}
                    editing={false}
                    pinned={m.id === pinnedMessageId}
                    onStartEdit={onStartEdit}
                    onCancelEdit={onCancelEdit}
                    onSubmitEdit={onSubmitEdit}
                    replyTarget={replyTargets?.[0]}
                    onReply={onReply}
                  />
                )}
              </StepRow>
            </div>
          );
        }
        return (
          <>
          {!user && m.relayVia && <RelayViaLabel message={m} />}
          <Bubble
            message={m}
            emerging={emerging}
            eagerAttachments={eagerAttachments}
            // #9862: the message that closes a settled run keeps its bar in
            // sight, so the run's end time is that bar's time, never a second one
            runEnd={turnEnd?.id === m.id && m.role === "bot" && m.kind === "text"}
            editing={editing}
            pinned={m.id === pinnedMessageId}
            versions={versions}
            onStartEdit={onStartEdit}
            onCancelEdit={onCancelEdit}
            onSubmitEdit={onSubmitEdit}
            // only the last answer offers Regenerate; the others keep
            // their props when this callback changes
            onRegenerate={regenerate}
            replyTarget={replyTargets?.[0]}
            onReply={onReply}
            toolRun={item.toolRun && <ChatActivityRun item={item.toolRun} messages={item.toolRun.messages} place={place} focusedId={focusedId} nameOf={botNames(bots)} insideReply />}
          />
          {/* #2694: each point of a brief, rated where it was said */}
          {!user && m.briefItems?.length ? <BriefItemsFeedback message={m} botId={botId} threadId={threadId} /> : null}
          </>
        );
      }
    }
  })();
  if (!row) return divider && <div key={m.sendId ?? m.id} className="contents">{divider}</div>;
  return (
    <VirtualRow key={m.sendId ?? m.id} rowKey={rowKey} eager={eager || (m.kind === "options" && pendingApprovals([m]).length > 0)} estimate={TRANSCRIPT_ROW_ESTIMATE} className={rowClass}>
      {dayAt !== undefined && <TranscriptDate at={dayAt} now={dateReference} />}
      {divider}
      <div className="contents" data-mid={m.id}>
        {row}
        {m.followUpSuggestions?.length ? <WidgetSuggestions reply={m} /> : null}
        {m.memoryLean?.length ? <ReplyMemoryRefs entries={m.memoryLean} botId={botId} /> : null}
        {seenFaces && <SeenByRow faces={seenFaces} end time={formatTime} />}
        {/* #9862: a card closing a settled run wears the end time under the
            row; a text message's own bar time already reads as it */}
        {turnEnd && turnEnd.id === m.id && !(m.role === "bot" && m.kind === "text") && <RunEndTime at={turnEnd.at} />}
      </div>
    </VirtualRow>
  );
}

type RowProps = Parameters<typeof MessagesListItem>[0];

function sameExchange(a: ExchangeRun, b: ExchangeRun): boolean {
  return a.id === b.id && shallowEqual(a.messages, b.messages) && shallowEqual(a.party, b.party) && equalRows(a.ends, b.ends);
}

function sameTarget(a: GotoTarget, b: GotoTarget): boolean {
  if (a.key !== b.key) return false;
  if (a.kind === "exchange" && b.kind === "exchange") return sameExchange(a.run, b.run);
  if (a.kind === "conversation" && b.kind === "conversation") return shallowEqual(a.row, b.row) && shallowEqual(a.self, b.self);
  return a.kind === "thread" && b.kind === "thread" && a.message === b.message;
}

// Grouping can change what a row paints even when its messages are reused.
export function sameListedItem(a: ListedItem, b: ListedItem): boolean {
  if (a === b) return true;
  if (a.kind === "message") return b.kind === "message" && a.message === b.message && a.askedBy === b.askedBy &&
    (a.toolRun === b.toolRun || Boolean(a.toolRun && b.toolRun && sameListedItem(a.toolRun, b.toolRun)));
  if (a.kind === "exchange") return b.kind === "exchange" && sameExchange(a.run, b.run);
  if (a.kind === "voiceCall") return b.kind === "voiceCall" && a.callId === b.callId && shallowEqual(a.messages, b.messages);
  if (b.kind === "message" || b.kind === "exchange" || b.kind === "voiceCall") return false;
  if (a.id !== b.id || !shallowEqual(a.messages, b.messages)) return false;
  switch (a.kind) {
    case "run":
      return b.kind === "run" && a.closed === b.closed && a.toolCard === b.toolCard &&
        a.cardStartedAt === b.cardStartedAt && a.elapsedMs === b.elapsedMs && shallowEqual(a.askedBy, b.askedBy);
    case "askLine":
      return b.kind === "askLine" && equalRows(a.asks, b.asks);
    case "incomingLine":
      return b.kind === "incomingLine" && a.verb === b.verb && equalRows(a.entries, b.entries);
    case "messagedLine":
      return b.kind === "messagedLine" && a.recipients.length === b.recipients.length
        && a.recipients.every((entry, index) => {
          const other = b.recipients[index]!;
          return entry.key === other.key && entry.message === other.message && shallowEqual(entry.comm, other.comm);
        });
    case "gotoGroup":
      return b.kind === "gotoGroup" && a.targets.length === b.targets.length
        && a.targets.every((target, index) => sameTarget(target, b.targets[index]!));
    case "files":
      return b.kind === "files";
  }
}

export const TranscriptRow = memo(function TranscriptRow(props: RowProps) {
  const first = listedItemMessages(props.item)[0];
  return (
    <StepBoundary stepId={stepIdOf(first)} fallbackText={stepFallbackText(first)}>
      <MessagesListItem {...props} />
    </StepBoundary>
  );
}, (previous, next) => {
  const { item: a, versions: aVersions, replyTargets: aReplies, accessPlace: aAccess, ...aProps } = previous;
  const { item: b, versions: bVersions, replyTargets: bReplies, accessPlace: bAccess, ...bProps } = next;
  return sameListedItem(a, b) && shallowEqual(aProps, bProps)
    && shallowEqual(aVersions, bVersions) && shallowEqual(aReplies, bReplies) && shallowEqual(aAccess, bAccess);
});

/** A routine run's row draws its form at its place (#4234); while the pinned
 * card over the composer holds that form, the row keeps only the compact
 * history line, never a second live copy. */
function RunRowWithHeldWidget({ message, botId, threadId, widget }: { message: Message; botId: string; threadId: string | undefined; widget: Message | undefined }) {
  const held = usePinnedHeld();
  return <RoutineRunRow message={message} botId={botId} threadId={threadId} widget={widget} widgetHeld={Boolean(widget && held.has(widget.id))} />;
}

// A call record and a status line follow the turn (a live call, a step still
// running): they read it themselves, so the other rows do not.
function BusyCallRecordRow(props: Omit<Parameters<typeof CallRecordRow>[0], "busy">) {
  return <CallRecordRow {...props} busy={use(ChatBusyContext)} />;
}

function BusyStatusActivityRow(props: Omit<Parameters<typeof StatusActivityRow>[0], "busy">) {
  return <StatusActivityRow {...props} busy={use(ChatBusyContext)} />;
}

function ChatActivityRun({ item, messages, place, focusedId, nameOf, liveRun, renderMessage, insideReply = false }: {
  item: ChatToolRun;
  messages: Message[];
  place: EffectivePlace;
  focusedId?: string | null;
  nameOf: ReturnType<typeof botNames>;
  /** the turn this row folds still runs, derived from the live turns (#4437); a card inside a reply draws none of its own */
  liveRun?: boolean;
  renderMessage?: (message: Message) => ReactNode;
  insideReply?: boolean;
}) {
  const busy = use(ChatBusyContext);
  const liveTools = useContext(LiveToolsContext);
  const liveTurns = useContext(LiveTurnsContext);
  const liveRunNow = liveRun ?? (!item.closed && foldsLiveTurn(messages, liveTurns));
  // A legacy turn has no id to look up: the shared live-tool rule
  // (liveToolIds, read from the rows the running call already lights) says
  // whether this card runs. A receipt an earlier turn left incomplete never
  // starts ticking when the next request begins; a call the live turn holds
  // still does.
  const legacyLive = Boolean(item.toolCard && !insideReply && !item.closed && !messages[0]?.turnId && busy &&
    liveTools.has(messages[0]!.id));
  const bubbleClass = useBotReplyBubbleClass();
  const widths = useChatBubbleWidthClasses();
  const run = (
    <ActivityRun
      messages={messages}
      elapsedMs={item.elapsedMs}
      cardStartedAt={item.cardStartedAt}
      live={legacyLive || liveRunNow}
      toolCard={item.toolCard}
      focusedId={focusedId}
      nameOf={nameOf}
      renderStep={(step) => (
        <div className="contents" data-mid={step.id}>
          <ActivityChip message={step} place={place} askedBy={item.askedBy?.[step.id]} card={item.toolCard} cardLive={legacyLive} />
        </div>
      )}
      renderMessage={renderMessage}
    />
  );
  return item.toolCard && !insideReply
    ? <div className={cn("min-w-0 self-start rounded-[18px]", widths.wide, bubbleClass)} data-chat-bubble>{run}</div>
    : run;
}
