// One older waiting card folded under the newest that asks the same thing.
// Answering it answers only this card. The likeness rule is shared.
import { t } from "@/lib/i18n";
import type { PinnedItem } from "@/lib/pending-question";
import { servedWidgetMessage, servedWordsCard } from "@/lib/pinned-waiting";
import type { Bot, useStore } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";
import { CardCloseButton } from "../AskCard";
import { CardMarkdown } from "../CardMarkdown";
import { PersonRequestCard, ServedItemCard } from "../InputRequestCard";
import { OptionCard } from "../OptionCard";
import { PendingApprovalActions, PendingApprovalPanel, type Pending } from "../PendingApproval";
import { QuestionCard } from "../QuestionCard";
import { WidgetMessage } from "../widget/WidgetMessage";
import { XHeldDraft, heldXDraftOf } from "../XHeldDraft";

export function FoldedPinnedCard({
  item,
  threadId,
  bot,
  groupId,
  botFor,
  name,
  locale,
  onAnswered,
  onAnswerFailed,
  onSkip,
  onCancelTurn,
}: {
  item: PinnedItem;
  threadId: string;
  bot?: Bot;
  groupId?: string;
  botFor: (pending: Pending) => Bot | undefined;
  name: string;
  locale?: string;
  onAnswered: () => void;
  onAnswerFailed: () => void;
  onSkip?: () => void;
  onCancelTurn: () => void;
}) {
  const dispatch = useStoreDispatch();
  const askedIn = item.threadId ?? threadId;
  const cardBotId = item.kind === "question" ? bot?.id ?? item.item.botId : item.item.botId;
  const adminPin = item.kind === "approval" && Boolean(item.pending.message.card?.adminApproval);
  const skipButton = onSkip
    ? <CardCloseButton label={t(adminPin ? "common.close" : "waitingCard.skipAria")} onClick={onSkip} className="ms-0" />
    : null;
  return (
    <div className="px-1 pb-2 pt-1">
      <div className="mb-1 flex min-w-0 items-center gap-2 px-3">
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink-secondary">{name}</span>
        {skipButton}
      </div>
      <FoldedBody
        item={item}
        askedIn={askedIn}
        bot={bot}
        groupId={groupId}
        name={name}
        locale={locale}
        cardBotId={cardBotId}
        botFor={botFor}
        dispatch={dispatch}
        onAnswered={onAnswered}
        onAnswerFailed={onAnswerFailed}
        onCancelTurn={onCancelTurn}
        screenThread={threadId}
      />
    </div>
  );
}

function questionBot(message: { from?: { botId?: string } }, bot: Bot | undefined, name: string): Pick<Bot, "name"> & { id?: string } {
  if (message.from?.botId && message.from.botId !== bot?.id) return { id: message.from.botId, name };
  return bot ? { id: bot.id, name: bot.name } : { name };
}

function FoldedBody({
  item, askedIn, bot, groupId, name, locale, cardBotId, botFor, dispatch, onAnswered, onAnswerFailed, onCancelTurn, screenThread,
}: {
  item: PinnedItem;
  askedIn: string;
  bot?: Bot;
  groupId?: string;
  name: string;
  locale?: string;
  cardBotId: string;
  botFor: (pending: Pending) => Bot | undefined;
  dispatch: ReturnType<typeof useStore>["dispatch"];
  onAnswered: () => void;
  onAnswerFailed: () => void;
  onCancelTurn: () => void;
  screenThread: string;
}) {
  if (item.kind === "other") {
    return (
      <div className="px-3" data-pinned-body="other">
        {servedWidgetMessage(item.item)
          ? <WidgetMessage key={item.key} botId={item.item.botId} threadId={askedIn} message={servedWidgetMessage(item.item)!} />
          : servedWordsCard(item.item)
            ? <ServedItemCard key={item.key} item={item.item} />
            : <CardMarkdown text={item.item.text || item.item.title} className="text-[14px] leading-5 text-ink" />}
      </div>
    );
  }
  if (item.kind === "request") {
    return (
      <div className="px-3" data-pinned-body="request">
        <PersonRequestCard key={item.key} message={item.message} card={item.card} threadId={askedIn} conversationBotId={item.item.botId} embedded />
      </div>
    );
  }
  if (item.kind === "offer") {
    return (
      <div className="px-3" data-pinned-body="offer">
        <OptionCard key={item.key} botId={item.message.from?.botId ?? item.item.botId} threadId={askedIn} message={item.message} embedded />
      </div>
    );
  }
  if (item.kind === "question") {
    return (
      <div className="px-3" data-pinned-body="question">
        {!item.message.card?.questionRequest ? (
          <OptionCard key={item.key} botId={cardBotId} groupId={groupId} threadId={askedIn} message={item.message} embedded />
        ) : (
          <QuestionCard
            key={item.key}
            threadId={askedIn}
            bot={questionBot(item.message, bot, name)}
            message={item.message}
            embedded
            onAnswered={onAnswered}
            onAnswerFailed={onAnswerFailed}
          />
        )}
      </div>
    );
  }
  if (heldXDraftOf(item.pending.message)) {
    return (
      <div className="px-3" data-pinned-body="x-post">
        <XHeldDraft
          key={`${item.key}-x`}
          message={item.pending.message}
          threadId={item.pending.threadId ?? askedIn}
          requestId={item.pending.message.card?.approvalOrigin?.requestId ?? item.pending.requestId}
          onDecided={onAnswered}
          onDecideFailed={onAnswerFailed}
        />
      </div>
    );
  }
  const cancel = item.pending.threadId && item.pending.threadId !== screenThread && botFor(item.pending)
    ? item.pending.askedBy !== undefined || item.threadId
      ? () => dispatch({ type: "interrupt", botId: botFor(item.pending)!.id, threadId: item.pending.threadId! })
      : () => dispatch({ type: "stopParallelTask", botId: botFor(item.pending)!.id, threadId: item.pending.threadId! })
    : onCancelTurn;
  return (
    <div data-pinned-body="approval">
      <PendingApprovalPanel
        key={`${item.key}-panel`}
        pending={item.pending}
        count={1}
        index={0}
        bot={botFor(item.pending)}
        askerName={name}
        locale={locale}
        controls={null}
      />
      <PendingApprovalActions
        key={`${item.key}-actions`}
        pending={item.pending}
        threadId={askedIn}
        bot={botFor(item.pending)}
        onDecided={onAnswered}
        onDecideFailed={onAnswerFailed}
        onCancelTurn={cancel}
      />
    </div>
  );
}
